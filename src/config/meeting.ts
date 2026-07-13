import { getActiveMeetingConfigRow, isSupabaseConfigured } from '../lib/supabase'

export interface MeetingConfig {
  meetingId: string
  meetingTitle: string
  sessionTitle: string
  date: string
  location: string
  description: string
  singleMenus: string[]
  seasoningOptions: string[]
  knownCombos: string[]
}

export const defaultMeetingConfig: MeetingConfig = {
  meetingId: '2026-07-17-lotteria-01',
  meetingTitle: '메인은 거들 뿐, 사이드 메뉴 도장깨기',
  sessionTitle: '1회차 롯데리아 편',
  date: '2026년 7월 17일 오후 3시',
  location: '롯데리아 잠실새내점 2층',
  description: '롯데리아 사이드 메뉴를 맛보고 최고의 메뉴와 꿀조합을 뽑아요.',
  singleMenus: ['감자튀김', '양념감자', '치즈스틱', '치킨너겟', '오징어링'],
  seasoningOptions: ['어니언', '치즈', '칠리'],
  knownCombos: [
    '감자튀김 + 아이스크림',
    '양념감자 + 아이스크림',
    '치즈스틱 + 칠리소스',
    '치킨너겟 + 치즈소스',
  ],
}

export const ACTIVE_MEETING_CONFIG_KEY = 'side-menu-vote:activeMeetingConfig'

export interface MeetingConfigDraft {
  meetingId: string
  meetingTitle: string
  sessionTitle: string
  dateText: string
  timeText: string
  location: string
  description: string
  singleMenus: string[]
  seasoningOptions: string[]
  knownCombos: string[]
}

function draftToMeetingConfig(draft: MeetingConfigDraft): MeetingConfig {
  return {
    meetingId: draft.meetingId,
    meetingTitle: draft.meetingTitle,
    sessionTitle: draft.sessionTitle,
    date: [draft.dateText, draft.timeText].filter(Boolean).join(' '),
    location: draft.location,
    description: draft.description,
    singleMenus: draft.singleMenus,
    seasoningOptions: draft.seasoningOptions,
    knownCombos: draft.knownCombos,
  }
}

function loadCachedActiveConfig(): MeetingConfig | null {
  try {
    const raw = localStorage.getItem(ACTIVE_MEETING_CONFIG_KEY)
    if (!raw) {
      return null
    }
    return draftToMeetingConfig(JSON.parse(raw) as MeetingConfigDraft)
  } catch {
    return null
  }
}

export const meetingConfig: MeetingConfig =
  loadCachedActiveConfig() ?? defaultMeetingConfig

if (isSupabaseConfigured()) {
  getActiveMeetingConfigRow()
    .then((row) => {
      if (!row) {
        return
      }
      const changed = row.meeting_id !== meetingConfig.meetingId
      Object.assign(
        meetingConfig,
        draftToMeetingConfig({
          meetingId: row.meeting_id,
          meetingTitle: row.meeting_title,
          sessionTitle: row.session_title,
          dateText: row.date_text,
          timeText: row.time_text,
          location: row.location,
          description: row.description,
          singleMenus: row.single_menus,
          seasoningOptions: row.seasoning_options,
          knownCombos: row.known_combos,
        }),
      )
      localStorage.setItem(
        ACTIVE_MEETING_CONFIG_KEY,
        JSON.stringify({
          meetingId: row.meeting_id,
          meetingTitle: row.meeting_title,
          sessionTitle: row.session_title,
          dateText: row.date_text,
          timeText: row.time_text,
          location: row.location,
          description: row.description,
          singleMenus: row.single_menus,
          seasoningOptions: row.seasoning_options,
          knownCombos: row.known_combos,
        }),
      )
      if (changed && !sessionStorage.getItem('side-menu-vote:configReloaded')) {
        sessionStorage.setItem('side-menu-vote:configReloaded', '1')
        window.location.reload()
      }
    })
    .catch(() => {})
}
