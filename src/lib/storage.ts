import {
  ACTIVE_MEETING_CONFIG_KEY,
  type MeetingConfigDraft,
} from '../config/meeting'

export interface SingleMenuRating {
  taste: number
  texture: number
  reorder: number
}

export interface CustomCombo {
  comboName: string
  menu: string
  seasoning: string
  description: string
  teamName: string
}

export interface ParticipantData {
  deviceId: string
  name: string
  nickname: string
  teamName: string
  isNamePublic: boolean
  singleMenuRatings: Record<string, SingleMenuRating>
  seasoningVotes: string[]
  comboVotes: string[]
  customCombos: CustomCombo[]
  customComboVotes: string[]
  favoriteMenu: string
  review: string
  completed: boolean
  photoUploaded: boolean
  candidateExcluded: boolean
}

export type ParticipantsByDevice = Record<string, ParticipantData>

interface MeetingStorage {
  resultsRevealed: boolean
  participants: ParticipantsByDevice
}

const DEVICE_ID_KEY = 'side-menu-vote:deviceId'
const MEETING_KEY_PREFIX = 'side-menu-vote:meeting:'

function getMeetingStorageKey(meetingId: string): string {
  return `${MEETING_KEY_PREFIX}${meetingId}`
}

function createId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID()
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function readMeetingStorage(meetingId: string): MeetingStorage {
  const raw = localStorage.getItem(getMeetingStorageKey(meetingId))
  if (!raw) {
    return { resultsRevealed: false, participants: {} }
  }
  return JSON.parse(raw) as MeetingStorage
}

function writeMeetingStorage(meetingId: string, data: MeetingStorage): void {
  localStorage.setItem(getMeetingStorageKey(meetingId), JSON.stringify(data))
}

export function getDeviceId(): string {
  const existing = localStorage.getItem(DEVICE_ID_KEY)
  if (existing) {
    return existing
  }
  const id = createId()
  localStorage.setItem(DEVICE_ID_KEY, id)
  return id
}

export function getParticipantData(
  meetingId: string,
  deviceId: string = getDeviceId(),
): ParticipantData | undefined {
  return readMeetingStorage(meetingId).participants[deviceId]
}

export function saveParticipantData(
  meetingId: string,
  data: Omit<ParticipantData, 'deviceId'>,
): ParticipantData {
  const deviceId = getDeviceId()
  const storage = readMeetingStorage(meetingId)
  const participantData: ParticipantData = { ...data, deviceId }
  storage.participants[deviceId] = participantData
  writeMeetingStorage(meetingId, storage)
  return participantData
}

export function getAllParticipants(meetingId: string): ParticipantsByDevice {
  return readMeetingStorage(meetingId).participants
}

export function hasVoted(
  meetingId: string,
  deviceId: string = getDeviceId(),
): boolean {
  return getParticipantData(meetingId, deviceId) !== undefined
}

export function isResultsRevealed(meetingId: string): boolean {
  return readMeetingStorage(meetingId).resultsRevealed
}

export function setResultsRevealed(meetingId: string, revealed: boolean): void {
  const storage = readMeetingStorage(meetingId)
  storage.resultsRevealed = revealed
  writeMeetingStorage(meetingId, storage)
}

const MEETING_CONFIG_DRAFT_PREFIX = 'side-menu-vote:meetingConfigDraft:'

export function saveDraftMeetingConfig(draft: MeetingConfigDraft): void {
  localStorage.setItem(
    `${MEETING_CONFIG_DRAFT_PREFIX}${draft.meetingId}`,
    JSON.stringify(draft),
  )
}

export function activateLocalMeetingConfig(draft: MeetingConfigDraft): void {
  saveDraftMeetingConfig(draft)
  localStorage.setItem(ACTIVE_MEETING_CONFIG_KEY, JSON.stringify(draft))
}

export function setCandidateExcluded(
  meetingId: string,
  deviceId: string,
  excluded: boolean,
): void {
  const storage = readMeetingStorage(meetingId)
  const participant = storage.participants[deviceId]
  if (!participant) {
    return
  }
  participant.candidateExcluded = excluded
  writeMeetingStorage(meetingId, storage)
}

export function removeCustomCombo(meetingId: string, deviceId: string): void {
  const storage = readMeetingStorage(meetingId)
  const participant = storage.participants[deviceId]
  if (!participant) {
    return
  }
  participant.customCombos = []
  participant.customComboVotes = []
  participant.photoUploaded = false
  writeMeetingStorage(meetingId, storage)
}
