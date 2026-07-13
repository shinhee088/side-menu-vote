import { useEffect, useState } from 'react'
import JSZip from 'jszip'
import { meetingConfig, type MeetingConfigDraft } from '../config/meeting'
import {
  activateLocalMeetingConfig,
  getAllParticipants,
  isResultsRevealed,
  removeCustomCombo,
  saveDraftMeetingConfig,
  setCandidateExcluded,
  setResultsRevealed,
  type ParticipantData,
  type ParticipantsByDevice,
} from '../lib/storage'
import {
  activateMeetingConfigRow,
  deleteComboPhoto,
  getResultOpen,
  getSignedPhotoUrl,
  isSupabaseConfigured,
  listComboPhotos,
  saveMeetingConfigRow,
  setResultOpen,
  type ComboPhoto,
} from '../lib/supabase'

const ADMIN_PASSWORD = import.meta.env.VITE_ADMIN_PASSWORD as
  | string
  | undefined

function tallyVotes(
  participants: ParticipantData[],
  pick: (p: ParticipantData) => string[],
): Record<string, number> {
  const counts: Record<string, number> = {}
  participants.forEach((p) => {
    pick(p).forEach((value) => {
      if (!value) {
        return
      }
      counts[value] = (counts[value] ?? 0) + 1
    })
  })
  return counts
}

function sanitizeFileName(value: string): string {
  return value.replace(/[\\/:*?"<>|]/g, '_')
}

function parseListInput(value: string): string[] {
  return value
    .split(/[\n,]/)
    .map((v) => v.trim())
    .filter((v) => v !== '')
}

function makeNextConfigFormState() {
  return {
    meetingId: '',
    meetingTitle: meetingConfig.meetingTitle,
    sessionTitle: meetingConfig.sessionTitle,
    dateText: meetingConfig.date,
    timeText: '',
    location: meetingConfig.location,
    description: meetingConfig.description,
    singleMenus: meetingConfig.singleMenus.join(', '),
    seasoningOptions: meetingConfig.seasoningOptions.join(', '),
    knownCombos: meetingConfig.knownCombos.join(', '),
  }
}

function buildPhotoFileName(
  comboName: string,
  nickname: string,
  index: number,
): string {
  return `${sanitizeFileName(meetingConfig.sessionTitle)}_${sanitizeFileName(
    comboName,
  )}_${sanitizeFileName(nickname)}_${index}.jpg`
}

function AdminPage() {
  const [password, setPassword] = useState('')
  const [isAuthenticated, setIsAuthenticated] = useState(false)
  const [loginError, setLoginError] = useState('')
  const [participants, setParticipants] = useState<ParticipantsByDevice>(() =>
    getAllParticipants(meetingConfig.meetingId),
  )
  const [resultsRevealed, setResultsRevealedState] = useState(false)
  const [photos, setPhotos] = useState<ComboPhoto[]>([])
  const [photoUrls, setPhotoUrls] = useState<Record<string, string>>({})
  const [selectedPhotoIds, setSelectedPhotoIds] = useState<Set<string>>(
    new Set(),
  )
  const [photosLoading, setPhotosLoading] = useState(false)
  const [nextConfig, setNextConfig] = useState(makeNextConfigFormState)

  function refresh() {
    setParticipants(getAllParticipants(meetingConfig.meetingId))
  }

  async function refreshResultsStatus() {
    const open = isSupabaseConfigured()
      ? await getResultOpen(meetingConfig.meetingId)
      : isResultsRevealed(meetingConfig.meetingId)
    setResultsRevealedState(open)
  }

  async function handleRefreshAll() {
    refresh()
    await refreshResultsStatus()
    await refreshPhotos()
  }

  async function refreshPhotos() {
    if (!isSupabaseConfigured()) {
      return
    }
    setPhotosLoading(true)
    try {
      const list = await listComboPhotos(meetingConfig.meetingId)
      setPhotos(list)
      const urlEntries = await Promise.all(
        list.map(async (photo) => {
          const url = await getSignedPhotoUrl(photo.storage_path)
          return [photo.id, url] as const
        }),
      )
      setPhotoUrls(Object.fromEntries(urlEntries))
    } finally {
      setPhotosLoading(false)
    }
  }

  useEffect(() => {
    if (isAuthenticated) {
      refreshPhotos()
      refreshResultsStatus()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated])

  function comboNameFor(photo: ComboPhoto): string {
    return (
      participants[photo.participant_id]?.customCombos[0]?.comboName ??
      '알 수 없음'
    )
  }

  async function downloadPhoto(photo: ComboPhoto, index: number) {
    const url = photoUrls[photo.id]
    if (!url) {
      return
    }
    const res = await fetch(url)
    const blob = await res.blob()
    const objectUrl = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = objectUrl
    link.download = buildPhotoFileName(
      comboNameFor(photo),
      participants[photo.participant_id]?.nickname || '참여자',
      index,
    )
    link.click()
    URL.revokeObjectURL(objectUrl)
  }

  async function downloadPhotosAsZip(targetPhotos: ComboPhoto[]) {
    const zip = new JSZip()
    await Promise.all(
      targetPhotos.map(async (photo, index) => {
        const url = photoUrls[photo.id]
        if (!url) {
          return
        }
        const res = await fetch(url)
        const blob = await res.blob()
        zip.file(
          buildPhotoFileName(
            comboNameFor(photo),
            participants[photo.participant_id]?.nickname || '참여자',
            index + 1,
          ),
          blob,
        )
      }),
    )
    const zipBlob = await zip.generateAsync({ type: 'blob' })
    const url = URL.createObjectURL(zipBlob)
    const link = document.createElement('a')
    link.href = url
    link.download = `${sanitizeFileName(meetingConfig.sessionTitle)}_꿀조합사진.zip`
    link.click()
    URL.revokeObjectURL(url)
  }

  function toggleSelectPhoto(id: string) {
    setSelectedPhotoIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) {
        next.delete(id)
      } else {
        next.add(id)
      }
      return next
    })
  }

  async function handleDeletePhoto(photo: ComboPhoto) {
    const confirmed = window.confirm('이 사진을 삭제할까요? 되돌릴 수 없습니다.')
    if (!confirmed) {
      return
    }
    await deleteComboPhoto(photo)
    await refreshPhotos()
  }

  function photoUrlForParticipant(deviceId: string): string | undefined {
    const photo = photos.find((p) => p.participant_id === deviceId)
    return photo ? photoUrls[photo.id] : undefined
  }

  function handleToggleCandidateExcluded(deviceId: string, excluded: boolean) {
    setCandidateExcluded(meetingConfig.meetingId, deviceId, excluded)
    refresh()
  }

  async function handleRemoveCandidate(deviceId: string) {
    const confirmed = window.confirm('이 후보를 삭제할까요? 되돌릴 수 없습니다.')
    if (!confirmed) {
      return
    }
    removeCustomCombo(meetingConfig.meetingId, deviceId)
    const photo = photos.find((p) => p.participant_id === deviceId)
    if (photo && isSupabaseConfigured()) {
      await deleteComboPhoto(photo)
      await refreshPhotos()
    }
    refresh()
  }

  function handleLogin() {
    if (ADMIN_PASSWORD === undefined) {
      setLoginError('관리자 비밀번호가 설정되어 있지 않습니다.')
      return
    }
    if (password.trim() === ADMIN_PASSWORD.trim()) {
      setIsAuthenticated(true)
      setLoginError('')
      return
    }
    setLoginError('비밀번호가 일치하지 않습니다.')
  }

  async function handleToggleResults() {
    const next = !resultsRevealed
    if (isSupabaseConfigured()) {
      await setResultOpen(meetingConfig.meetingId, next)
    } else {
      setResultsRevealed(meetingConfig.meetingId, next)
    }
    await refreshResultsStatus()
  }

  function handleResetAll() {
    const confirmed = window.confirm(
      '모든 참여자 데이터를 초기화할까요? 되돌릴 수 없습니다.',
    )
    if (!confirmed) {
      return
    }
    localStorage.removeItem(`side-menu-vote:meeting:${meetingConfig.meetingId}`)
    refresh()
  }

  function handleDownloadJson() {
    const blob = new Blob([JSON.stringify(participants, null, 2)], {
      type: 'application/json',
    })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `${meetingConfig.meetingId}-results.json`
    link.click()
    URL.revokeObjectURL(url)
  }

  function handleCopyCurrentConfig() {
    setNextConfig(makeNextConfigFormState())
  }

  function buildNextConfigDraft(): MeetingConfigDraft | null {
    const singleMenus = parseListInput(nextConfig.singleMenus)
    const seasoningOptions = parseListInput(nextConfig.seasoningOptions)
    const knownCombos = parseListInput(nextConfig.knownCombos)
    if (
      nextConfig.meetingId.trim() === '' ||
      nextConfig.meetingTitle.trim() === '' ||
      nextConfig.sessionTitle.trim() === '' ||
      nextConfig.dateText.trim() === '' ||
      nextConfig.location.trim() === '' ||
      singleMenus.length === 0
    ) {
      return null
    }
    return {
      meetingId: nextConfig.meetingId.trim(),
      meetingTitle: nextConfig.meetingTitle.trim(),
      sessionTitle: nextConfig.sessionTitle.trim(),
      dateText: nextConfig.dateText.trim(),
      timeText: nextConfig.timeText.trim(),
      location: nextConfig.location.trim(),
      description: nextConfig.description.trim(),
      singleMenus,
      seasoningOptions,
      knownCombos,
    }
  }

  async function handleSaveNextConfig() {
    const draft = buildNextConfigDraft()
    if (!draft) {
      window.alert('필수 항목을 모두 입력해주세요.')
      return
    }
    if (!window.confirm('다음 회차 설정을 저장할까요?')) {
      return
    }
    if (isSupabaseConfigured()) {
      await saveMeetingConfigRow({
        meeting_id: draft.meetingId,
        meeting_title: draft.meetingTitle,
        session_title: draft.sessionTitle,
        date_text: draft.dateText,
        time_text: draft.timeText,
        location: draft.location,
        description: draft.description,
        single_menus: draft.singleMenus,
        seasoning_options: draft.seasoningOptions,
        known_combos: draft.knownCombos,
      })
    } else {
      saveDraftMeetingConfig(draft)
    }
    window.alert('저장했습니다.')
  }

  async function handleActivateNextConfig() {
    const draft = buildNextConfigDraft()
    if (!draft) {
      window.alert('필수 항목을 모두 입력해주세요.')
      return
    }
    if (
      !window.confirm(
        '다음 회차를 활성화할까요? 참여자 화면에 즉시 반영됩니다.',
      )
    ) {
      return
    }
    if (isSupabaseConfigured()) {
      await activateMeetingConfigRow({
        meeting_id: draft.meetingId,
        meeting_title: draft.meetingTitle,
        session_title: draft.sessionTitle,
        date_text: draft.dateText,
        time_text: draft.timeText,
        location: draft.location,
        description: draft.description,
        single_menus: draft.singleMenus,
        seasoning_options: draft.seasoningOptions,
        known_combos: draft.knownCombos,
      })
    } else {
      activateLocalMeetingConfig(draft)
    }
    window.alert('다음 회차를 활성화했습니다. 참여자는 새로고침 시 새 설정을 봅니다.')
  }

  if (!isAuthenticated) {
    return (
      <section>
        <h1>Admin</h1>
        <div>
          <label htmlFor="admin-password">비밀번호</label>
          <input
            id="admin-password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>
        <button type="button" onClick={handleLogin}>
          로그인
        </button>
        {loginError && <p>{loginError}</p>}
      </section>
    )
  }

  const participantList = Object.values(participants)
  const seasoningCounts = tallyVotes(participantList, (p) => p.seasoningVotes)
  const comboCounts = tallyVotes(participantList, (p) => p.comboVotes)
  const customComboVoteCounts = tallyVotes(
    participantList,
    (p) => p.customComboVotes,
  )

  return (
    <section className="admin-page">
      <h1>Admin</h1>

      <div className="admin-actions">
        <button type="button" onClick={handleToggleResults}>
          결과 {resultsRevealed ? '비공개로 전환' : '공개하기'}
        </button>
        <button type="button" onClick={handleDownloadJson}>
          JSON 다운로드
        </button>
        <button type="button" className="secondary-button" onClick={handleRefreshAll}>
          새로고침
        </button>
        <button
          type="button"
          className="secondary-button"
          onClick={() =>
            window.open(
              `${window.location.origin}${import.meta.env.BASE_URL}#/results`,
              '_blank',
            )
          }
        >
          참여자 결과 페이지 열기
        </button>
      </div>
      <button type="button" className="danger-button" onClick={handleResetAll}>
        전체 초기화
      </button>

      <div className="card admin-section">
        <h2>참여 인원: {participantList.length}명</h2>

        <h3>참여자 목록</h3>
        <ul>
          {participantList.map((p) => (
            <li key={p.deviceId}>
              {p.name} {p.nickname ? `(${p.nickname})` : ''}{' '}
              {p.teamName ? `[팀: ${p.teamName}]` : ''}
            </li>
          ))}
        </ul>

        <h3>시즈닝 투표 결과</h3>
        <ul>
          {Object.entries(seasoningCounts).map(([option, count]) => (
            <li key={option}>
              {option}: {count}표
            </li>
          ))}
        </ul>

        <h3>기본 꿀조합 투표 결과</h3>
        <ul>
          {Object.entries(comboCounts).map(([combo, count]) => (
            <li key={combo}>
              {combo}: {count}표
            </li>
          ))}
        </ul>

        <h3>창작 꿀조합 투표 결과</h3>
        <ul>
          {Object.entries(customComboVoteCounts).map(([ownerDeviceId, count]) => {
            const owner = participants[ownerDeviceId]
            const author = owner
              ? owner.teamName || owner.nickname || owner.name
              : ownerDeviceId
            return (
              <li key={ownerDeviceId}>
                {owner?.customCombos[0]?.comboName ?? ownerDeviceId} ({author}):{' '}
                {count}표
              </li>
            )
          })}
        </ul>

        <h3>블라인드 투표 후보 관리</h3>
        {participantList.filter((p) => p.customCombos.length > 0).length === 0 ? (
          <p>아직 등록된 후보가 없습니다.</p>
        ) : (
          <ul>
            {participantList
              .filter((p) => p.customCombos.length > 0)
              .map((p) => {
                const combo = p.customCombos[0]
                const photoUrl = photoUrlForParticipant(p.deviceId)
                return (
                  <li key={p.deviceId} className="card admin-candidate-card">
                    {photoUrl && (
                      <img
                        className="photo-thumb"
                        src={photoUrl}
                        alt={combo.comboName}
                      />
                    )}
                    <p>조합명: {combo.comboName}</p>
                    <p>구분: {combo.teamName ? '팀' : '개인'}</p>
                    <p>이름: {p.name}</p>
                    <p>닉네임: {p.nickname || '없음'}</p>
                    <p>팀명: {combo.teamName || '없음'}</p>
                    <p>득표수: {customComboVoteCounts[p.deviceId] ?? 0}표</p>
                    <p>사진 업로드: {p.photoUploaded ? '완료' : '미완료'}</p>
                    <button
                      type="button"
                      className="secondary-button"
                      onClick={() =>
                        handleToggleCandidateExcluded(
                          p.deviceId,
                          !p.candidateExcluded,
                        )
                      }
                    >
                      {p.candidateExcluded ? '공개로 전환' : '제외로 전환'}
                    </button>
                    <button
                      type="button"
                      className="secondary-button"
                      onClick={() => handleRemoveCandidate(p.deviceId)}
                    >
                      후보 삭제
                    </button>
                  </li>
                )
              })}
          </ul>
        )}
      </div>

      <div className="card admin-section">
        <h2>후기</h2>
        <ul>
          {participantList.map((p) => (
            <li key={p.deviceId}>
              {p.name}: {p.favoriteMenu} - {p.review}
            </li>
          ))}
        </ul>
      </div>

      <div className="card admin-section">
        <h2>참여자 업로드 사진</h2>
        {!isSupabaseConfigured() ? (
          <p>온라인 저장 연결 후 사용할 수 있어요.</p>
        ) : photosLoading ? (
          <p>사진을 불러오는 중...</p>
        ) : photos.length === 0 ? (
          <p>아직 업로드된 사진이 없습니다.</p>
        ) : (
          <>
            <div className="admin-actions">
              <button
                type="button"
                onClick={() =>
                  downloadPhotosAsZip(
                    photos.filter((p) => selectedPhotoIds.has(p.id)),
                  )
                }
                disabled={selectedPhotoIds.size === 0}
              >
                선택 다운로드
              </button>
              <button type="button" onClick={() => downloadPhotosAsZip(photos)}>
                전체 다운로드
              </button>
            </div>
            <ul>
              {photos.map((photo, index) => (
                <li key={photo.id} className="card admin-candidate-card">
                  <input
                    type="checkbox"
                    checked={selectedPhotoIds.has(photo.id)}
                    onChange={() => toggleSelectPhoto(photo.id)}
                  />
                  {photoUrls[photo.id] && (
                    <img
                      className="photo-thumb"
                      src={photoUrls[photo.id]}
                      alt={comboNameFor(photo)}
                      onClick={() => window.open(photoUrls[photo.id], '_blank')}
                    />
                  )}
                  <p>조합: {comboNameFor(photo)}</p>
                  <p>
                    참여자: {participants[photo.participant_id]?.name ?? '알 수 없음'}{' '}
                    ({participants[photo.participant_id]?.nickname || '닉네임 없음'})
                  </p>
                  <p>팀명: {photo.team_name || '없음'}</p>
                  <p>업로드: {new Date(photo.created_at).toLocaleString()}</p>
                  <p>후기 사용 동의: {photo.consent_for_post ? 'O' : 'X'}</p>
                  <button
                    type="button"
                    onClick={() => downloadPhoto(photo, index + 1)}
                  >
                    개별 다운로드
                  </button>
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={() => handleDeletePhoto(photo)}
                  >
                    삭제
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>

      <div className="card admin-section">
      <h2>다음 도장깨기 설정</h2>
      <div className="card">
        <div className="field">
          <label htmlFor="nextMeetingId">meetingId (필수)</label>
          <input
            id="nextMeetingId"
            type="text"
            value={nextConfig.meetingId}
            onChange={(e) =>
              setNextConfig((prev) => ({ ...prev, meetingId: e.target.value }))
            }
          />
        </div>
        <div className="field">
          <label htmlFor="nextMeetingTitle">다음 브랜드 또는 주제 (필수)</label>
          <input
            id="nextMeetingTitle"
            type="text"
            value={nextConfig.meetingTitle}
            onChange={(e) =>
              setNextConfig((prev) => ({ ...prev, meetingTitle: e.target.value }))
            }
          />
        </div>
        <div className="field">
          <label htmlFor="nextSessionTitle">다음 회차명 (필수)</label>
          <input
            id="nextSessionTitle"
            type="text"
            value={nextConfig.sessionTitle}
            onChange={(e) =>
              setNextConfig((prev) => ({ ...prev, sessionTitle: e.target.value }))
            }
          />
        </div>
        <div className="field">
          <label htmlFor="nextDateText">날짜 (필수)</label>
          <input
            id="nextDateText"
            type="text"
            value={nextConfig.dateText}
            onChange={(e) =>
              setNextConfig((prev) => ({ ...prev, dateText: e.target.value }))
            }
          />
        </div>
        <div className="field">
          <label htmlFor="nextTimeText">시간</label>
          <input
            id="nextTimeText"
            type="text"
            value={nextConfig.timeText}
            onChange={(e) =>
              setNextConfig((prev) => ({ ...prev, timeText: e.target.value }))
            }
          />
        </div>
        <div className="field">
          <label htmlFor="nextLocation">장소 (필수)</label>
          <input
            id="nextLocation"
            type="text"
            value={nextConfig.location}
            onChange={(e) =>
              setNextConfig((prev) => ({ ...prev, location: e.target.value }))
            }
          />
        </div>
        <div className="field">
          <label htmlFor="nextDescription">한 줄 소개</label>
          <input
            id="nextDescription"
            type="text"
            value={nextConfig.description}
            onChange={(e) =>
              setNextConfig((prev) => ({ ...prev, description: e.target.value }))
            }
          />
        </div>
        <div className="field">
          <label htmlFor="nextSingleMenus">
            단품 메뉴 목록 (쉼표 또는 줄바꿈, 필수)
          </label>
          <input
            id="nextSingleMenus"
            type="text"
            value={nextConfig.singleMenus}
            onChange={(e) =>
              setNextConfig((prev) => ({ ...prev, singleMenus: e.target.value }))
            }
          />
        </div>
        <div className="field">
          <label htmlFor="nextSeasoningOptions">
            시즈닝 목록 (쉼표 또는 줄바꿈)
          </label>
          <input
            id="nextSeasoningOptions"
            type="text"
            value={nextConfig.seasoningOptions}
            onChange={(e) =>
              setNextConfig((prev) => ({
                ...prev,
                seasoningOptions: e.target.value,
              }))
            }
          />
        </div>
        <div className="field">
          <label htmlFor="nextKnownCombos">
            기본 꿀조합 목록 (쉼표 또는 줄바꿈)
          </label>
          <input
            id="nextKnownCombos"
            type="text"
            value={nextConfig.knownCombos}
            onChange={(e) =>
              setNextConfig((prev) => ({ ...prev, knownCombos: e.target.value }))
            }
          />
        </div>
        <button type="button" className="secondary-button" onClick={handleCopyCurrentConfig}>
          다음 회차 설정 복사
        </button>
        <button type="button" onClick={handleSaveNextConfig}>
          저장
        </button>
        <button type="button" onClick={handleActivateNextConfig}>
          다음 회차 활성화
        </button>
      </div>
      </div>
    </section>
  )
}

export default AdminPage
