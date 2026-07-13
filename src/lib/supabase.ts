const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string | undefined
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as
  | string
  | undefined

const BUCKET = 'combo-photos'
const ALLOWED_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp']
const MAX_SIZE_BYTES = 5 * 1024 * 1024
const MAX_DIMENSION = 1600

export interface ComboPhoto {
  id: string
  meeting_id: string
  participant_id: string
  custom_combo_id: string | null
  storage_path: string
  original_name: string | null
  mime_type: string | null
  size_bytes: number | null
  consent_for_post: boolean
  team_name: string | null
  created_at: string
}

export function isSupabaseConfigured(): boolean {
  return Boolean(SUPABASE_URL) && Boolean(SUPABASE_ANON_KEY)
}

export function validateComboPhotoFile(file: File): string | null {
  if (!ALLOWED_TYPES.includes(file.type)) {
    return 'jpg, png, webp 파일만 업로드할 수 있어요.'
  }
  if (file.size > MAX_SIZE_BYTES) {
    return '파일 크기는 5MB 이하만 가능해요.'
  }
  return null
}

async function compressImage(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, MAX_DIMENSION / Math.max(bitmap.width, bitmap.height))
  const width = Math.round(bitmap.width * scale)
  const height = Math.round(bitmap.height * scale)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    throw new Error('이미지 변환에 실패했습니다.')
  }
  ctx.drawImage(bitmap, 0, 0, width, height)
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) =>
        blob ? resolve(blob) : reject(new Error('이미지 변환에 실패했습니다.')),
      'image/jpeg',
      0.8,
    )
  })
}

function buildStoragePath(meetingId: string, participantId: string): string {
  const random = Math.random().toString(36).slice(2, 8)
  return `${meetingId}/${participantId}/${Date.now()}-${random}.jpg`
}

async function supabaseFetch(path: string, init: RequestInit): Promise<Response> {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    throw new Error('Supabase가 설정되어 있지 않습니다.')
  }
  const res = await fetch(`${SUPABASE_URL}${path}`, {
    ...init,
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
      ...(init.headers ?? {}),
    },
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(text || `요청에 실패했습니다. (${res.status})`)
  }
  return res
}

export async function uploadComboPhoto(params: {
  meetingId: string
  participantId: string
  customComboId?: string | null
  file: File
  consentForPost: boolean
  teamName?: string | null
}): Promise<ComboPhoto> {
  const compressed = await compressImage(params.file)
  const storagePath = buildStoragePath(params.meetingId, params.participantId)

  await supabaseFetch(`/storage/v1/object/${BUCKET}/${storagePath}`, {
    method: 'POST',
    headers: { 'Content-Type': 'image/jpeg' },
    body: compressed,
  })

  const res = await supabaseFetch('/rest/v1/combo_photos', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
    },
    body: JSON.stringify({
      meeting_id: params.meetingId,
      participant_id: params.participantId,
      custom_combo_id: params.customComboId ?? null,
      storage_path: storagePath,
      original_name: params.file.name,
      mime_type: 'image/jpeg',
      size_bytes: compressed.size,
      consent_for_post: params.consentForPost,
      team_name: params.teamName ?? null,
    }),
  })
  const rows = (await res.json()) as ComboPhoto[]
  return rows[0]
}

export async function listComboPhotos(meetingId: string): Promise<ComboPhoto[]> {
  const res = await supabaseFetch(
    `/rest/v1/combo_photos?meeting_id=eq.${encodeURIComponent(meetingId)}&select=*&order=created_at.desc`,
    { method: 'GET' },
  )
  return (await res.json()) as ComboPhoto[]
}

export async function getSignedPhotoUrl(storagePath: string): Promise<string> {
  const res = await supabaseFetch(
    `/storage/v1/object/sign/${BUCKET}/${storagePath}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expiresIn: 300 }),
    },
  )
  const data = (await res.json()) as { signedURL: string }
  return `${SUPABASE_URL}/storage/v1${data.signedURL}`
}

export async function getResultOpen(meetingId: string): Promise<boolean> {
  const res = await supabaseFetch(
    `/rest/v1/meeting_status?meeting_id=eq.${encodeURIComponent(meetingId)}&select=result_open`,
    { method: 'GET' },
  )
  const rows = (await res.json()) as { result_open: boolean }[]
  return rows[0]?.result_open ?? false
}

export async function setResultOpen(
  meetingId: string,
  open: boolean,
): Promise<void> {
  await supabaseFetch('/rest/v1/meeting_status', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates',
    },
    body: JSON.stringify({ meeting_id: meetingId, result_open: open }),
  })
}

export interface MeetingConfigRow {
  meeting_id: string
  meeting_title: string
  session_title: string
  date_text: string
  time_text: string
  location: string
  description: string
  single_menus: string[]
  seasoning_options: string[]
  known_combos: string[]
  is_active: boolean
}

export async function getActiveMeetingConfigRow(): Promise<MeetingConfigRow | null> {
  const res = await supabaseFetch(
    '/rest/v1/meeting_configs?is_active=eq.true&select=*&limit=1',
    { method: 'GET' },
  )
  const rows = (await res.json()) as MeetingConfigRow[]
  return rows[0] ?? null
}

export async function saveMeetingConfigRow(
  config: Omit<MeetingConfigRow, 'is_active'>,
): Promise<void> {
  await supabaseFetch('/rest/v1/meeting_configs', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates',
    },
    body: JSON.stringify({ ...config, is_active: false }),
  })
}

export async function activateMeetingConfigRow(
  config: Omit<MeetingConfigRow, 'is_active'>,
): Promise<void> {
  await supabaseFetch('/rest/v1/meeting_configs', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates',
    },
    body: JSON.stringify({ ...config, is_active: true }),
  })
  await supabaseFetch(
    `/rest/v1/meeting_configs?meeting_id=neq.${encodeURIComponent(config.meeting_id)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ is_active: false }),
    },
  )
}

export async function deleteComboPhoto(photo: ComboPhoto): Promise<void> {
  await supabaseFetch('/storage/v1/object/remove', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prefixes: [photo.storage_path] }),
  })
  await supabaseFetch(`/rest/v1/combo_photos?id=eq.${photo.id}`, {
    method: 'DELETE',
  })
}
