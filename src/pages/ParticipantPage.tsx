import { useEffect, useState, type ChangeEvent, type ReactNode } from 'react'
import { meetingConfig } from '../config/meeting'
import {
  getAllParticipants,
  getDeviceId,
  getParticipantData,
  isResultsRevealed,
  saveParticipantData,
  type CustomCombo,
  type ParticipantData,
  type SingleMenuRating,
} from '../lib/storage'
import {
  getResultOpen,
  getSignedPhotoUrl,
  isSupabaseConfigured,
  listComboPhotos,
  uploadComboPhoto,
  validateComboPhotoFile,
} from '../lib/supabase'

const DESCRIPTION_MAX_LENGTH = 80
const TOTAL_STEPS = 9

const existingData = getParticipantData(meetingConfig.meetingId)

const RATING_SCORES = [1, 2, 3, 4, 5]

function buildNotchedCirclePath(
  cx: number,
  cy: number,
  outerR: number,
  innerR: number,
  teeth: number,
): string {
  const step = Math.PI / teeth
  const points: string[] = []
  for (let i = 0; i < teeth * 2; i++) {
    const angle = i * step - Math.PI / 2
    const r = i % 2 === 0 ? outerR : innerR
    const x = (cx + r * Math.cos(angle)).toFixed(2)
    const y = (cy + r * Math.sin(angle)).toFixed(2)
    points.push(`${i === 0 ? 'M' : 'L'}${x},${y}`)
  }
  return `${points.join(' ')} Z`
}

const STAMP_NOTCH_PATH = buildNotchedCirclePath(130, 130, 128, 122, 28)

const STEP_LABELS = [
  '입장 도장',
  '단품 탐험',
  '시즈닝 대결',
  '기본 꿀조합',
  '비밀 조합 만들기',
  '꿀조합 촬영',
  '블라인드 투표',
  '오늘의 후기',
  '도장깨기 완료',
]

function StampBoard({ currentStep }: { currentStep: number }) {
  return (
    <div className="stamp-board">
      {STEP_LABELS.map((label, index) => {
        const stepNumber = index + 1
        const status =
          currentStep >= TOTAL_STEPS || stepNumber < currentStep
            ? 'done'
            : stepNumber === currentStep
              ? 'current'
              : 'todo'
        return (
          <div
            key={label}
            className={`stamp stamp-${status}`}
            title={label}
            aria-label={label}
          >
            {status === 'done' ? '✓' : stepNumber}
          </div>
        )
      })}
    </div>
  )
}

function tallyBy(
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

function topEntries(counts: Record<string, number>): {
  top: string[]
  max: number
} {
  const entries = Object.entries(counts)
  if (entries.length === 0) {
    return { top: [], max: 0 }
  }
  const max = Math.max(...entries.map(([, c]) => c))
  return { top: entries.filter(([, c]) => c === max).map(([k]) => k), max }
}

function computeResults() {
  const participants = Object.values(getAllParticipants(meetingConfig.meetingId))

  const menuAverages = meetingConfig.singleMenus
    .map((menu) => {
      const scores = participants
        .map((p) => p.singleMenuRatings[menu])
        .filter(
          (r): r is SingleMenuRating =>
            !!r && r.taste > 0 && r.texture > 0 && r.reorder > 0,
        )
        .map((r) => (r.taste + r.texture + r.reorder) / 3)
      const avg = scores.length
        ? scores.reduce((a, b) => a + b, 0) / scores.length
        : 0
      return { menu, avg, count: scores.length }
    })
    .filter((m) => m.count > 0)
  const topMenuAvg = menuAverages.length
    ? Math.max(...menuAverages.map((m) => m.avg))
    : 0
  const topMenus = menuAverages.filter((m) => m.avg === topMenuAvg)

  const seasoningTop = topEntries(tallyBy(participants, (p) => p.seasoningVotes))
  const comboTop = topEntries(tallyBy(participants, (p) => p.comboVotes))
  const customComboTop = topEntries(
    tallyBy(participants, (p) => p.customComboVotes),
  )
  const mvpTop = topEntries(
    tallyBy(participants, (p) => (p.favoriteMenu ? [p.favoriteMenu] : [])),
  )
  const reviews = participants.map((p) => p.review).filter((r) => r.trim() !== '')

  return {
    participantCount: participants.length,
    topMenus,
    seasoningTop,
    comboTop,
    customComboTop,
    mvpTop,
    reviews,
  }
}

function findQuoteForMenu(menu: string): string | undefined {
  const participants = Object.values(getAllParticipants(meetingConfig.meetingId))
  return participants.find((p) => p.favoriteMenu === menu && p.review.trim() !== '')
    ?.review
}

function RankCard({
  title,
  items,
}: {
  title: string
  items: { name: string; metric: string; quote?: string }[]
}) {
  return (
    <div className="card result-card">
      <h3>👑 {title}</h3>
      {items.length === 0 ? (
        <p>아직 집계된 결과가 없어요</p>
      ) : (
        items.map((item) => (
          <div key={item.name}>
            <p className="result-name">{item.name}</p>
            <p>{item.metric}</p>
            {item.quote && <p className="notice">"{item.quote}"</p>}
          </div>
        ))
      )}
    </div>
  )
}

function ResultsPage({
  onBack,
}: {
  onBack: () => void
}) {
  const [status, setStatus] = useState<'loading' | 'closed' | 'ready'>('loading')
  const [data, setData] = useState<ReturnType<typeof computeResults> | null>(null)
  const [photoUrls, setPhotoUrls] = useState<Record<string, string>>({})

  useEffect(() => {
    let cancelled = false
    async function load() {
      setStatus('loading')
      const open = isSupabaseConfigured()
        ? await getResultOpen(meetingConfig.meetingId)
        : isResultsRevealed(meetingConfig.meetingId)
      if (!open) {
        if (!cancelled) {
          setStatus('closed')
        }
        return
      }
      const result = computeResults()
      if (cancelled) {
        return
      }
      setData(result)
      if (isSupabaseConfigured() && result.customComboTop.top.length > 0) {
        try {
          const photos = await listComboPhotos(meetingConfig.meetingId)
          const entries = await Promise.all(
            result.customComboTop.top.map(async (deviceId) => {
              const photo = photos.find((p) => p.participant_id === deviceId)
              if (!photo) {
                return null
              }
              const url = await getSignedPhotoUrl(photo.storage_path)
              return [deviceId, url] as const
            }),
          )
          if (!cancelled) {
            setPhotoUrls(
              Object.fromEntries(
                entries.filter((e): e is [string, string] => e !== null),
              ),
            )
          }
        } catch {
          // photo preview is optional; ignore failures
        }
      }
      if (!cancelled) {
        setStatus('ready')
      }
    }
    load()
    return () => {
      cancelled = true
    }
  }, [])

  if (status === 'loading') {
    return (
      <div className="screen">
        <div className="screen-body">
          <p>결과를 불러오는 중...</p>
        </div>
      </div>
    )
  }

  if (status === 'closed' || !data) {
    return (
      <div className="screen">
        <div className="screen-body">
          <p className="notice">
            아직 결과 집계 중이에요. 운영진이 공개하면 확인할 수 있어요.
          </p>
        </div>
        <div className="screen-footer">
          <button type="button" className="secondary-button" onClick={onBack}>
            참여자 화면으로 돌아가기
          </button>
        </div>
      </div>
    )
  }

  const participantsMap = getAllParticipants(meetingConfig.meetingId)

  return (
    <div className="screen">
      <div className="screen-body">
        <h2>오늘의 도장깨기 최종 결과</h2>
        <p>{meetingConfig.sessionTitle}</p>
        <p>{meetingConfig.date}</p>
        <p>{meetingConfig.location}</p>
        <p>참여 인원: {data.participantCount}명</p>

        <RankCard
          title="단품 사이드 메뉴 1위"
          items={data.topMenus.map((m) => ({
            name: m.menu,
            metric: `평균 ${m.avg.toFixed(2)}점`,
            quote: findQuoteForMenu(m.menu),
          }))}
        />
        <RankCard
          title="시즈닝 1위"
          items={data.seasoningTop.top.map((name) => ({
            name,
            metric: `${data.seasoningTop.max}표`,
          }))}
        />
        <RankCard
          title="기본 꿀조합 1위"
          items={data.comboTop.top.map((name) => ({
            name,
            metric: `${data.comboTop.max}표`,
          }))}
        />

        {data.customComboTop.top.length === 0 ? (
          <div className="card result-card">
            <h3>👑 창작 꿀조합 1위</h3>
            <p>아직 집계된 결과가 없어요</p>
          </div>
        ) : (
          data.customComboTop.top.map((deviceId) => {
            const owner = participantsMap[deviceId]
            const combo = owner?.customCombos[0]
            const author = owner
              ? owner.teamName || owner.nickname || owner.name
              : '알 수 없음'
            return (
              <div key={deviceId} className="card result-card result-card-gold">
                <p className="result-crown-copy">오늘의 꿀조합 왕좌는!</p>
                <h3>
                  👑 {author}의 '{combo?.comboName ?? '알 수 없음'}'
                </h3>
                <p className="result-crown-copy">사이드 메뉴 챔피언 등극!</p>
                <p>사용 메뉴: {combo?.menu}</p>
                <p>사용 소스/시즈닝: {combo?.seasoning || '없음'}</p>
                <p>{combo?.description}</p>
                {photoUrls[deviceId] && (
                  <img
                    className="photo-thumb"
                    src={photoUrls[deviceId]}
                    alt={combo?.comboName}
                  />
                )}
                <p>득표수: {data.customComboTop.max}표</p>
              </div>
            )
          })
        )}

        <RankCard
          title="오늘의 사이드 메뉴 MVP"
          items={data.mvpTop.top.map((name) => ({
            name,
            metric: `${data.mvpTop.max}표`,
            quote: findQuoteForMenu(name),
          }))}
        />

        <div className="card">
          <h3>참여자 한 줄 후기 모음</h3>
          {data.reviews.length === 0 ? (
            <p>아직 등록된 후기가 없어요</p>
          ) : (
            data.reviews.map((r, i) => <p key={i}>· {r}</p>)
          )}
        </div>
        <p>다음 도장깨기도 함께해요</p>
      </div>
      <div className="screen-footer">
        <button type="button" className="secondary-button" onClick={onBack}>
          완료 도장 다시 보기
        </button>
        <button type="button" className="secondary-button" onClick={onBack}>
          참여자 화면으로 돌아가기
        </button>
      </div>
    </div>
  )
}

function ParticipantPage() {
  const [viewResults, setViewResults] = useState(
    () => window.location.hash === '#/results',
  )
  const [step, setStep] = useState(existingData?.completed ? 9 : 1)
  const [isNavigating, setIsNavigating] = useState(false)
  const [completed, setCompleted] = useState(existingData?.completed ?? false)
  const [showCompletionStamp, setShowCompletionStamp] = useState(false)
  const [stampVisible, setStampVisible] = useState(false)
  const [name, setName] = useState(existingData?.name ?? '')
  const [nickname, setNickname] = useState(existingData?.nickname ?? '')
  const [teamName, setTeamName] = useState(existingData?.teamName ?? '')
  const [isNamePublic, setIsNamePublic] = useState(
    existingData?.isNamePublic ?? true,
  )
  const [singleMenuRatings, setSingleMenuRatings] = useState<
    Record<string, SingleMenuRating>
  >(existingData?.singleMenuRatings ?? {})
  const [seasoningVote, setSeasoningVote] = useState(
    existingData?.seasoningVotes?.[0] ?? '',
  )
  const [comboVote, setComboVote] = useState(
    existingData?.comboVotes?.[0] ?? '',
  )
  const existingCustomCombo = existingData?.customCombos?.[0]
  const [customComboName, setCustomComboName] = useState(
    existingCustomCombo?.comboName ?? '',
  )
  const [customComboMenu, setCustomComboMenu] = useState(
    existingCustomCombo?.menu ?? '',
  )
  const [customComboSeasoning, setCustomComboSeasoning] = useState(
    existingCustomCombo?.seasoning ?? '',
  )
  const [showOtherSeasoning, setShowOtherSeasoning] = useState(
    () =>
      !!existingCustomCombo?.seasoning &&
      existingCustomCombo.seasoning !== '사용 안 함' &&
      !meetingConfig.seasoningOptions.includes(existingCustomCombo.seasoning),
  )
  const [customComboDescription, setCustomComboDescription] = useState(
    existingCustomCombo?.description ?? '',
  )
  const [participationMode, setParticipationMode] = useState<
    'individual' | 'team'
  >(existingCustomCombo?.teamName ? 'team' : 'individual')
  const [photoUploaded, setPhotoUploaded] = useState(
    existingData?.photoUploaded ?? false,
  )
  const [customComboVote, setCustomComboVote] = useState(
    existingData?.customComboVotes?.[0] ?? '',
  )
  const [favoriteMenu, setFavoriteMenu] = useState(
    existingData?.favoriteMenu ?? '',
  )
  const [review, setReview] = useState(existingData?.review ?? '')

  const [photoFile, setPhotoFile] = useState<File | null>(null)
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState('')
  const [photoConsent, setPhotoConsent] = useState(false)
  const [photoUploadStatus, setPhotoUploadStatus] = useState<
    'idle' | 'uploading' | 'success' | 'error'
  >('idle')
  const [photoError, setPhotoError] = useState('')
  const [, setUploadedPhotoPath] = useState('')

  useEffect(() => {
    if (!stampVisible) {
      return
    }
    const timer = setTimeout(() => setStampVisible(false), 900)
    return () => clearTimeout(timer)
  }, [stampVisible])

  useEffect(() => {
    window.scrollTo({ top: 0 })
    document.querySelector('.screen-body')?.scrollTo({ top: 0 })
    setIsNavigating(false)
  }, [step])

  function goToStep(next: number) {
    if (isNavigating) {
      return
    }
    setIsNavigating(true)
    setStep(next)
  }

  function triggerStamp() {
    setStampVisible(true)
  }

  function saveCurrentData(
    completedOverride?: boolean,
    photoUploadedOverride?: boolean,
  ) {
    const effectiveTeamName =
      participationMode === 'team' ? teamName.trim() : ''
    const customCombo: CustomCombo | null =
      customComboName.trim() !== '' && customComboMenu.trim() !== ''
        ? {
            comboName: customComboName,
            menu: customComboMenu,
            seasoning: customComboSeasoning,
            description: customComboDescription,
            teamName: effectiveTeamName,
          }
        : null

    saveParticipantData(meetingConfig.meetingId, {
      name,
      nickname,
      teamName: effectiveTeamName,
      isNamePublic,
      singleMenuRatings,
      seasoningVotes: seasoningVote ? [seasoningVote] : [],
      comboVotes: comboVote ? [comboVote] : [],
      customCombos: customCombo ? [customCombo] : [],
      customComboVotes: customComboVote ? [customComboVote] : [],
      favoriteMenu,
      review,
      completed: completedOverride ?? completed,
      photoUploaded: photoUploadedOverride ?? photoUploaded,
      candidateExcluded: existingData?.candidateExcluded ?? false,
    })
  }

  function handleNameStepNext() {
    if (name.trim() === '') {
      return
    }
    saveCurrentData()
    triggerStamp()
    goToStep(2)
  }

  function handleRatingChange(
    menu: string,
    field: keyof SingleMenuRating,
    score: number,
  ) {
    setSingleMenuRatings((prev) => ({
      ...prev,
      [menu]: {
        taste: prev[menu]?.taste ?? 0,
        texture: prev[menu]?.texture ?? 0,
        reorder: prev[menu]?.reorder ?? 0,
        [field]: score,
      },
    }))
  }

  function isMenuFullyRated(menu: string): boolean {
    const rating = singleMenuRatings[menu]
    return (
      rating !== undefined &&
      rating.taste > 0 &&
      rating.texture > 0 &&
      rating.reorder > 0
    )
  }

  const hasAtLeastOneRatedMenu = meetingConfig.singleMenus.some(
    isMenuFullyRated,
  )

  function handleMenuStepNext() {
    if (!hasAtLeastOneRatedMenu) {
      return
    }
    saveCurrentData()
    triggerStamp()
    goToStep(3)
  }

  function handleSeasoningStepNext() {
    if (seasoningVote === '') {
      return
    }
    saveCurrentData()
    triggerStamp()
    goToStep(4)
  }

  function handleComboStepNext() {
    if (comboVote === '') {
      return
    }
    saveCurrentData()
    triggerStamp()
    goToStep(5)
  }

  function handleCustomComboSave() {
    if (customComboName.trim() === '' || customComboMenu.trim() === '') {
      return
    }
    if (participationMode === 'team' && teamName.trim() === '') {
      return
    }
    saveCurrentData()
    triggerStamp()
    goToStep(6)
  }

  function handlePhotoChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) {
      return
    }
    const validationError = validateComboPhotoFile(file)
    if (validationError) {
      setPhotoError(validationError)
      setPhotoUploadStatus('error')
      return
    }
    if (photoPreviewUrl) {
      URL.revokeObjectURL(photoPreviewUrl)
    }
    setPhotoFile(file)
    setPhotoPreviewUrl(URL.createObjectURL(file))
    setPhotoUploadStatus('idle')
    setPhotoError('')
    setUploadedPhotoPath('')
  }

  function handlePhotoReset() {
    if (photoPreviewUrl) {
      URL.revokeObjectURL(photoPreviewUrl)
    }
    setPhotoFile(null)
    setPhotoPreviewUrl('')
    setPhotoUploadStatus('idle')
    setPhotoError('')
    setUploadedPhotoPath('')
  }

  async function handlePhotoUpload() {
    if (!photoFile || !photoConsent) {
      return
    }
    setPhotoUploadStatus('uploading')
    setPhotoError('')
    try {
      const photo = await uploadComboPhoto({
        meetingId: meetingConfig.meetingId,
        participantId: ownDeviceId,
        customComboId: null,
        file: photoFile,
        consentForPost: photoConsent,
        teamName: participationMode === 'team' ? teamName.trim() || null : null,
      })
      setUploadedPhotoPath(photo.storage_path)
      setPhotoUploadStatus('success')
      setPhotoUploaded(true)
      saveCurrentData(undefined, true)
      triggerStamp()
    } catch (err) {
      setPhotoError(
        err instanceof Error ? err.message : '업로드에 실패했습니다.',
      )
      setPhotoUploadStatus('error')
    }
  }

  const canProceedPhotoStep = isSupabaseConfigured()
    ? photoUploadStatus === 'success'
    : photoFile !== null && photoConsent

  function handlePhotoStepNext() {
    if (!canProceedPhotoStep) {
      return
    }
    if (!isSupabaseConfigured()) {
      setPhotoUploaded(true)
      saveCurrentData(undefined, true)
    }
    triggerStamp()
    goToStep(7)
  }

  function handleCustomComboVoteSave() {
    if (votableCombos.length > 0 && customComboVote === '') {
      return
    }
    saveCurrentData()
    triggerStamp()
    goToStep(8)
  }

  function handleReviewStepNext() {
    if (favoriteMenu === '') {
      return
    }
    const alreadyCompleted = completed
    setCompleted(true)
    saveCurrentData(true)
    if (!alreadyCompleted) {
      setShowCompletionStamp(true)
    }
    goToStep(9)
  }

  const ownDeviceId = getDeviceId()
  const [resultsRevealed, setResultsRevealedState] = useState(false)

  async function handleCheckResults() {
    const open = isSupabaseConfigured()
      ? await getResultOpen(meetingConfig.meetingId)
      : isResultsRevealed(meetingConfig.meetingId)
    setResultsRevealedState(open)
  }

  useEffect(() => {
    if (step !== 9) {
      return
    }
    handleCheckResults()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step])

  useEffect(() => {
    if (step !== 9 || photoPreviewUrl || !isSupabaseConfigured()) {
      return
    }
    let cancelled = false
    listComboPhotos(meetingConfig.meetingId)
      .then((list) => {
        const own = list.find((p) => p.participant_id === ownDeviceId)
        if (!own || cancelled) {
          return
        }
        return getSignedPhotoUrl(own.storage_path).then((url) => {
          if (!cancelled) {
            setPhotoPreviewUrl(url)
            setUploadedPhotoPath(own.storage_path)
          }
        })
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step])

  const ownTeamName = participationMode === 'team' ? teamName.trim() : ''
  const votableCombosRaw = Object.entries(
    getAllParticipants(meetingConfig.meetingId),
  )
    .filter(
      ([deviceId, participant]) =>
        deviceId !== ownDeviceId &&
        participant.photoUploaded &&
        !participant.candidateExcluded &&
        (!ownTeamName || participant.teamName !== ownTeamName),
    )
    .flatMap(([deviceId, participant]) =>
      participant.customCombos.map((combo) => ({
        ownerDeviceId: deviceId,
        combo,
      })),
    )
  const seenCandidateKeys = new Set<string>()
  const votableCombos = votableCombosRaw
    .filter(({ ownerDeviceId, combo }) => {
      const key = combo.teamName ? `team:${combo.teamName}` : `device:${ownerDeviceId}`
      if (seenCandidateKeys.has(key)) {
        return false
      }
      seenCandidateKeys.add(key)
      return true
    })
    .map((item, index) => ({
      ...item,
      label: String.fromCharCode(65 + index),
    }))

  const [candidatePhotoUrls, setCandidatePhotoUrls] = useState<
    Record<string, string>
  >({})

  useEffect(() => {
    if (step !== 7 || !isSupabaseConfigured() || votableCombos.length === 0) {
      return
    }
    let cancelled = false
    listComboPhotos(meetingConfig.meetingId)
      .then(async (list) => {
        const entries = await Promise.all(
          votableCombos.map(async ({ ownerDeviceId }) => {
            const photo = list.find((p) => p.participant_id === ownerDeviceId)
            if (!photo) {
              return null
            }
            const url = await getSignedPhotoUrl(photo.storage_path)
            return [ownerDeviceId, url] as const
          }),
        )
        if (!cancelled) {
          setCandidatePhotoUrls(
            Object.fromEntries(
              entries.filter((e): e is [string, string] => e !== null),
            ),
          )
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, votableCombos.length])

  function screen(currentStep: number, body: ReactNode, footer: ReactNode) {
    return (
      <div className="screen">
        <StampBoard currentStep={currentStep} />
        {stampVisible && (
          <div className="stamp-toast">
            <span className="stamp-toast-badge">●</span>도장 획득!
          </div>
        )}
        <div className="mission-title">{STEP_LABELS[currentStep - 1]}</div>
        <div className="screen-body">{body}</div>
        <div className="screen-footer">{footer}</div>
      </div>
    )
  }

  if (viewResults) {
    return (
      <ResultsPage
        onBack={() => {
          if (window.location.hash === '#/results') {
            window.location.hash = ''
            return
          }
          setViewResults(false)
        }}
      />
    )
  }

  if (step === 1) {
    return screen(
      1,
      <>
        <h1>오늘의 사이드 메뉴 도장깨기</h1>
        <p>{meetingConfig.meetingTitle}</p>
        <h2>{meetingConfig.sessionTitle}</h2>
        <p>{meetingConfig.date}</p>
        <p>{meetingConfig.location}</p>
        <p>{meetingConfig.description}</p>
        <div className="card">
          <div className="field">
            <label htmlFor="name">이름 (필수)</label>
            <input
              id="name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="nickname">닉네임 (선택)</label>
            <input
              id="nickname"
              type="text"
              value={nickname}
              onChange={(e) => setNickname(e.target.value)}
            />
          </div>
          <div className="field">
            <label className="checkbox-label" htmlFor="isNamePublic">
              <input
                id="isNamePublic"
                type="checkbox"
                checked={isNamePublic}
                onChange={(e) => setIsNamePublic(e.target.checked)}
              />
              이름 공개
            </label>
          </div>
        </div>
      </>,
      <button
        type="button"
        onClick={handleNameStepNext}
        disabled={isNavigating || name.trim() === ''}
      >
        첫 미션 시작
      </button>,
    )
  }

  const ratingFields: { key: keyof SingleMenuRating; label: string }[] = [
    { key: 'taste', label: '맛' },
    { key: 'texture', label: '식감' },
    { key: 'reorder', label: '재주문 의사' },
  ]

  if (step === 2) {
    return screen(
      2,
      <>
        {meetingConfig.singleMenus.map((menu) => (
          <div className="card" key={menu}>
            <h3>{menu}</h3>
            {ratingFields.map((field) => (
              <div className="rating-row" key={field.key}>
                <span className="rating-label">{field.label}</span>
                <div className="score-group">
                  {RATING_SCORES.map((score) => (
                    <button
                      key={score}
                      type="button"
                      className="score-button"
                      onClick={() => handleRatingChange(menu, field.key, score)}
                      aria-pressed={
                        singleMenuRatings[menu]?.[field.key] === score
                      }
                    >
                      {score}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        ))}
      </>,
      <>
        <button
          type="button"
          className="secondary-button"
          onClick={() => goToStep(1)}
          disabled={isNavigating}
        >
          ← 이전 미션
        </button>
        <button
          type="button"
          onClick={handleMenuStepNext}
          disabled={isNavigating || !hasAtLeastOneRatedMenu}
        >
          다음 미션 →
        </button>
      </>,
    )
  }

  if (step === 3) {
    return screen(
      3,
      <div className="option-list">
        {meetingConfig.seasoningOptions.map((option) => (
          <button
            key={option}
            type="button"
            className="option-button"
            onClick={() => setSeasoningVote(option)}
            aria-pressed={seasoningVote === option}
          >
            {option}
          </button>
        ))}
      </div>,
      <>
        <button
          type="button"
          className="secondary-button"
          onClick={() => goToStep(2)}
          disabled={isNavigating}
        >
          ← 이전 미션
        </button>
        <button
          type="button"
          onClick={handleSeasoningStepNext}
          disabled={isNavigating || seasoningVote === ''}
        >
          다음 미션 →
        </button>
      </>,
    )
  }

  if (step === 4) {
    return screen(
      4,
      <div className="option-list">
        {meetingConfig.knownCombos.map((combo) => (
          <button
            key={combo}
            type="button"
            className="card option-button"
            onClick={() => setComboVote(combo)}
            aria-pressed={comboVote === combo}
          >
            {combo}
          </button>
        ))}
      </div>,
      <>
        <button
          type="button"
          className="secondary-button"
          onClick={() => goToStep(3)}
          disabled={isNavigating}
        >
          ← 이전 미션
        </button>
        <button
          type="button"
          onClick={handleComboStepNext}
          disabled={isNavigating || comboVote === ''}
        >
          다음 미션 →
        </button>
      </>,
    )
  }

  if (step === 5) {
    return screen(
      5,
      <>
        <div className="field">
          <span>참여 방식 (필수)</span>
          <div className="option-list">
            <button
              type="button"
              className="option-button"
              onClick={() => setParticipationMode('individual')}
              aria-pressed={participationMode === 'individual'}
            >
              개인
            </button>
            <button
              type="button"
              className="option-button"
              onClick={() => setParticipationMode('team')}
              aria-pressed={participationMode === 'team'}
            >
              팀
            </button>
          </div>
        </div>
        {participationMode === 'team' && (
          <div className="field">
            <label htmlFor="teamName">팀명 (필수)</label>
            <input
              id="teamName"
              type="text"
              placeholder="예: 감튀연구소, 치즈폭주단, 단짠원정대"
              value={teamName}
              onChange={(e) => setTeamName(e.target.value)}
            />
          </div>
        )}
        <div className="field">
          <label htmlFor="customComboName">조합 이름 (필수)</label>
          <input
            id="customComboName"
            type="text"
            value={customComboName}
            onChange={(e) => setCustomComboName(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="customComboMenu">
            사용한 사이드 메뉴 (필수, 쉼표로 여러 개 입력 가능)
          </label>
          <input
            id="customComboMenu"
            type="text"
            value={customComboMenu}
            onChange={(e) => setCustomComboMenu(e.target.value)}
          />
        </div>
        <div className="field">
          <span>사용한 소스 또는 시즈닝 (선택)</span>
          <div className="option-list">
            {[...meetingConfig.seasoningOptions, '사용 안 함'].map((option) => (
              <button
                key={option}
                type="button"
                className="option-button"
                onClick={() => {
                  setShowOtherSeasoning(false)
                  setCustomComboSeasoning(
                    customComboSeasoning === option ? '' : option,
                  )
                }}
                aria-pressed={!showOtherSeasoning && customComboSeasoning === option}
              >
                {option}
              </button>
            ))}
            <button
              type="button"
              className="option-button"
              onClick={() => {
                setShowOtherSeasoning(true)
                setCustomComboSeasoning('')
              }}
              aria-pressed={showOtherSeasoning}
            >
              기타
            </button>
          </div>
          {showOtherSeasoning && (
            <input
              type="text"
              placeholder="직접 입력"
              value={customComboSeasoning}
              onChange={(e) => setCustomComboSeasoning(e.target.value)}
            />
          )}
        </div>
        <div className="field">
          <label htmlFor="customComboDescription">
            한 줄 설명 (최대 {DESCRIPTION_MAX_LENGTH}자)
          </label>
          <input
            id="customComboDescription"
            type="text"
            maxLength={DESCRIPTION_MAX_LENGTH}
            value={customComboDescription}
            onChange={(e) => setCustomComboDescription(e.target.value)}
          />
          <span className="char-count">
            {customComboDescription.length}/{DESCRIPTION_MAX_LENGTH}
          </span>
        </div>
      </>,
      <>
        <button
          type="button"
          className="secondary-button"
          onClick={() => goToStep(4)}
          disabled={isNavigating}
        >
          ← 이전 미션
        </button>
        <button
          type="button"
          onClick={handleCustomComboSave}
          disabled={
            isNavigating ||
            customComboName.trim() === '' ||
            customComboMenu.trim() === '' ||
            (participationMode === 'team' && teamName.trim() === '')
          }
        >
          다음 미션 →
        </button>
      </>,
    )
  }

  if (step === 6) {
    return screen(
      6,
      <>
        <p>만든 꿀조합이 잘 보이도록 음식만 촬영해주세요.</p>
        <p>사람 얼굴이나 주변 손님이 나오지 않도록 주의해주세요.</p>
        <div className="photo-preview">
          {photoPreviewUrl ? (
            <img src={photoPreviewUrl} alt="꿀조합 사진 미리보기" />
          ) : (
            <span>사진 미리보기</span>
          )}
        </div>
        <input
          id="combo-photo"
          type="file"
          accept="image/*"
          onChange={handlePhotoChange}
        />
        {photoPreviewUrl && photoUploadStatus !== 'success' && (
          <button
            type="button"
            className="secondary-button"
            onClick={handlePhotoReset}
          >
            사진 다시 선택
          </button>
        )}
        <label className="checkbox-label" htmlFor="photo-consent">
          <input
            id="photo-consent"
            type="checkbox"
            checked={photoConsent}
            onChange={(e) => setPhotoConsent(e.target.checked)}
          />
          업로드한 음식 사진은 당근 모임 후기 게시물에 사용될 수 있습니다. (필수)
        </label>
        {isSupabaseConfigured() ? (
          <>
            <button
              type="button"
              onClick={handlePhotoUpload}
              disabled={
                !photoFile ||
                !photoConsent ||
                photoUploadStatus === 'uploading' ||
                photoUploadStatus === 'success'
              }
            >
              {photoUploadStatus === 'uploading'
                ? '업로드 중...'
                : photoUploadStatus === 'error'
                  ? '다시 시도'
                  : '최종 도장 받기'}
            </button>
            {photoUploadStatus === 'error' && (
              <p className="notice">{photoError} 다시 시도해주세요.</p>
            )}
            {photoUploadStatus === 'success' && <p>사진 도장 획득!</p>}
          </>
        ) : (
          <p className="notice">온라인 저장 연결 후 실제 업로드됩니다.</p>
        )}
      </>,
      <>
        <button
          type="button"
          className="secondary-button"
          onClick={() => goToStep(5)}
          disabled={isNavigating}
        >
          ← 이전 미션
        </button>
        <button
          type="button"
          onClick={handlePhotoStepNext}
          disabled={isNavigating || !canProceedPhotoStep}
        >
          다음 미션 →
        </button>
      </>,
    )
  }

  if (step === 7) {
    return screen(
      7,
      votableCombos.length === 0 ? (
        <p>아직 투표할 수 있는 창작 꿀조합이 없습니다.</p>
      ) : (
        votableCombos.map(({ ownerDeviceId, combo, label }) => (
          <button
            key={ownerDeviceId}
            type="button"
            className="card option-button"
            onClick={() => setCustomComboVote(ownerDeviceId)}
            aria-pressed={customComboVote === ownerDeviceId}
          >
            <h3>후보 {label}</h3>
            {candidatePhotoUrls[ownerDeviceId] && (
              <img
                className="photo-thumb"
                src={candidatePhotoUrls[ownerDeviceId]}
                alt={combo.comboName}
              />
            )}
            <h3>{combo.comboName}</h3>
            <p>{combo.menu}</p>
            <p>소스/시즈닝: {combo.seasoning || '없음'}</p>
            <p>{combo.description}</p>
          </button>
        ))
      ),
      <>
        <button
          type="button"
          className="secondary-button"
          onClick={() => goToStep(6)}
          disabled={isNavigating}
        >
          ← 이전 미션
        </button>
        <button
          type="button"
          onClick={handleCustomComboVoteSave}
          disabled={
            isNavigating || (votableCombos.length > 0 && customComboVote === '')
          }
        >
          다음 미션 →
        </button>
      </>,
    )
  }

  if (step === 8) {
    return screen(
      8,
      <>
        <div className="field">
          <span>오늘 가장 맛있었던 메뉴 (필수)</span>
          <div className="option-list">
            {meetingConfig.singleMenus.map((menu) => (
              <button
                key={menu}
                type="button"
                className="option-button"
                onClick={() => setFavoriteMenu(menu)}
                aria-pressed={favoriteMenu === menu}
              >
                {menu}
              </button>
            ))}
          </div>
        </div>
        <div className="field">
          <label htmlFor="review">
            한 줄 후기 (최대 {DESCRIPTION_MAX_LENGTH}자)
          </label>
          <input
            id="review"
            type="text"
            maxLength={DESCRIPTION_MAX_LENGTH}
            value={review}
            onChange={(e) => setReview(e.target.value)}
          />
          <span className="char-count">
            {review.length}/{DESCRIPTION_MAX_LENGTH}
          </span>
        </div>
      </>,
      <>
        <button
          type="button"
          className="secondary-button"
          onClick={() => goToStep(7)}
          disabled={isNavigating}
        >
          ← 이전 미션
        </button>
        <button
          type="button"
          onClick={handleReviewStepNext}
          disabled={isNavigating || favoriteMenu === ''}
        >
          최종 도장 받기
        </button>
      </>,
    )
  }

  const displayName = teamName || nickname || name

  return (
    <div className="screen">
      <div className="progress-bar-wrap">
        <div className="progress-bar-track">
          <div className="progress-bar-fill" />
        </div>
        <span className="progress-bar-label">9/9 미션 완료</span>
      </div>
      <div className="screen-body result-screen-body">
        <div className="card result-hero-card">
          <div
            className={`final-stamp${showCompletionStamp ? ' final-stamp-animate' : ''}`}
            onAnimationEnd={() => setShowCompletionStamp(false)}
          >
            <svg viewBox="0 0 260 260" className="final-stamp-svg" aria-hidden="true">
              <defs>
                <filter id="stampWorn" x="-30%" y="-30%" width="160%" height="160%">
                  <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" seed="3" result="edgeNoise" />
                  <feDisplacementMap in="SourceGraphic" in2="edgeNoise" scale="2.2" result="displaced" />
                  <feTurbulence type="fractalNoise" baseFrequency="0.18" numOctaves="2" seed="9" result="wornNoise" />
                  <feColorMatrix
                    in="wornNoise"
                    type="matrix"
                    values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 6 -0.9"
                    result="wornMask"
                  />
                  <feComposite in="displaced" in2="wornMask" operator="in" />
                </filter>
                <polygon
                  id="star5"
                  points="0,-5 1.3,-1.5 5,0 1.3,1.5 0,5 -1.3,1.5 -5,0 -1.3,-1.5"
                />
                <path id="stampTopArc" d="M38,150 A92,92 0 0 1 222,150" fill="none" />
                <path id="stampBottomArc" d="M42,150 A92,92 0 0 0 218,150" fill="none" />
              </defs>
              <g filter="url(#stampWorn)" opacity="0.94">
                <path d={STAMP_NOTCH_PATH} fill="none" stroke="#E6383F" strokeWidth="5" strokeLinejoin="round" />
                <circle cx="130" cy="130" r="100" fill="none" stroke="#E6383F" strokeWidth="6" />
                <circle cx="130" cy="130" r="90" fill="none" stroke="#E6383F" strokeWidth="3" />
                <rect x="3" y="112.9" width="254" height="34.2" fill="#E6383F" />
                <use href="#star5" x="130" y="38" fill="#E6383F" />
                <use href="#star5" x="58" y="64" fill="#E6383F" />
                <use href="#star5" x="202" y="64" fill="#E6383F" />
                <use href="#star5" x="50" y="204" fill="#E6383F" />
                <use href="#star5" x="210" y="204" fill="#E6383F" />
              </g>
              <text className="final-stamp-curve-text" textAnchor="middle">
                <textPath href="#stampTopArc" startOffset="50%" textAnchor="middle">
                  사이드 꿀조합
                </textPath>
              </text>
              <text
                className="final-stamp-curve-text final-stamp-curve-text-lg"
                textAnchor="middle"
              >
                <textPath href="#stampBottomArc" startOffset="50%" textAnchor="middle">
                  맛도 있도라!
                </textPath>
              </text>
              <text
                x="130"
                y="168"
                textAnchor="middle"
                dominantBaseline="central"
                className="final-stamp-caption"
              >
                직접 먹어보고 인증
              </text>
              <text
                x="130"
                y="130"
                textAnchor="middle"
                dominantBaseline="central"
                className="final-stamp-ribbon-text"
              >
                도장깨기 성공!
              </text>
            </svg>
          </div>
          <span className="result-hero-label">오늘의 꿀조합</span>
          <div className="result-hero-summary">
            <div className="result-hero-field">
              <span className="result-hero-field-label">참여자</span>
              <span className="result-hero-name">{displayName}</span>
            </div>
            <div className="result-hero-field">
              <span className="result-hero-field-label">꿀조합 이름</span>
              <span className="result-hero-field-value">
                {customComboName || '등록 없음'}
              </span>
            </div>
            <div className="result-hero-field">
              <span className="result-hero-field-label">사용 메뉴</span>
              <span className="result-hero-field-value">
                {customComboMenu || '등록 없음'}
              </span>
            </div>
          </div>
          <p>{customComboDescription}</p>
          {photoPreviewUrl && (
            <img
              className="photo-thumb"
              src={photoPreviewUrl}
              alt="업로드한 꿀조합 사진"
            />
          )}
          <div className="result-hero-status">
            {resultsRevealed ? (
              <button type="button" onClick={() => setViewResults(true)}>
                오늘의 1등 결과 보기
              </button>
            ) : (
              <>
                <p>
                  운영진이 최종 결과를 공개하면 오늘의 1등 꿀조합을 확인할 수
                  있어요.
                </p>
                <button
                  type="button"
                  className="secondary-button"
                  onClick={handleCheckResults}
                >
                  결과 새로고침
                </button>
              </>
            )}
          </div>
        </div>
      </div>
      <div className="screen-footer">
        <button
          type="button"
          className="secondary-button"
          onClick={() => goToStep(8)}
        >
          ← 후기 수정하기
        </button>
        <button
          type="button"
          onClick={() => setViewResults(true)}
          disabled={!resultsRevealed}
        >
          결과 보기 →
        </button>
      </div>
    </div>
  )
}

export default ParticipantPage
