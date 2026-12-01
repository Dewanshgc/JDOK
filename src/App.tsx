import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent, type KeyboardEvent } from 'react'
import {
  ArrowUpRight,
  CheckCheck,
  Check,
  Camera,
  CornerDownLeft,
  Crown,
  Download,
  FileText,
  Image,
  LockKeyhole,
  LogOut,
  MessageCircle,
  MoreHorizontal,
  Palette,
  Pencil,
  Phone,
  Plus,
  Search,
  Send,
  Smile,
  ShieldCheck,
  ShieldAlert,
  Trash2,
  UserRound,
  UserPlus,
  UsersRound,
  Video,
  X,
} from 'lucide-react'
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth'
import {
  doc,
  setDoc,
  type Timestamp,
} from 'firebase/firestore'
import {
  createChat,
  addChatMembers,
  deleteChat,
  deleteMessage,
  downloadGroupPhoto,
  downloadProfilePhoto,
  editTextMessage,
  downloadFile,
  listChatMembers,
  listAvailableUsers,
  removeChatMember,
  removeFile,
  removeGroupPhoto,
  removeProfilePhoto,
  setChatMemberAdmin,
  sendFileMessage,
  sendTextMessage,
  subscribeToUserProfile,
  subscribeToMessages,
  subscribeToChats,
  transferGroupCreator,
  updateChatDetails,
  updateUserProfile,
  uploadFile,
  uploadGroupPhoto,
  uploadProfilePhoto,
  type Chat,
  type ChatFile,
  type ChatMessage,
  type ChatDirectoryUser,
  type UserProfile,
  mimeTypeForUpload,
} from './lib/chat'
import { auth, isFirebaseConfigured, requireFirebase } from './lib/firebase'
import './App.css'
import './theme.css'

const THEME_OPTIONS = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'warm', label: 'Warm' },
  { value: 'blue', label: 'Blue' },
] as const

type ThemeName = typeof THEME_OPTIONS[number]['value']

const MAX_UPLOAD_BYTES = 20 * 1024 * 1024
const MAX_AVATAR_BYTES = 3 * 1024 * 1024
const MESSAGE_EMOJIS = [
  { emoji: '😀', label: 'grinning face' },
  { emoji: '😂', label: 'face with tears of joy' },
  { emoji: '🥹', label: 'holding back tears' },
  { emoji: '😍', label: 'heart eyes' },
  { emoji: '😊', label: 'smiling face' },
  { emoji: '😎', label: 'cool face' },
  { emoji: '🤔', label: 'thinking face' },
  { emoji: '🙌', label: 'raised hands' },
  { emoji: '👏', label: 'clapping hands' },
  { emoji: '👍', label: 'thumbs up' },
  { emoji: '👎', label: 'thumbs down' },
  { emoji: '🙏', label: 'folded hands' },
  { emoji: '❤️', label: 'red heart' },
  { emoji: '💛', label: 'yellow heart' },
  { emoji: '🔥', label: 'fire' },
  { emoji: '✨', label: 'sparkles' },
  { emoji: '🎉', label: 'party popper' },
  { emoji: '💯', label: 'hundred points' },
  { emoji: '👀', label: 'eyes' },
  { emoji: '🤝', label: 'handshake' },
  { emoji: '✅', label: 'check mark' },
  { emoji: '❌', label: 'cross mark' },
  { emoji: '☕', label: 'hot beverage' },
  { emoji: '🌈', label: 'rainbow' },
] as const
const ALLOWED_AVATAR_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])
const ALLOWED_FILE_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'video/mp4',
  'video/webm',
  'application/pdf',
  'text/plain',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
])

function initials(value: string) {
  return value.trim().slice(0, 1).toUpperCase() || '?'
}

function formatTime(timestamp?: Timestamp) {
  if (!timestamp) return ''
  return timestamp.toDate().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

function formatSize(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function errorText(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.'
}

function authErrorText(error: unknown) {
  if (!(error instanceof Error)) return 'Something went wrong. Please try again.'
  const code = error.message.match(/auth\/([a-z-]+)/)?.[1]
  const messages: Record<string, string> = {
    'invalid-credential': 'The email or password is incorrect.',
    'invalid-email': 'Enter a valid email address.',
    'email-already-in-use': 'An account already exists with this email.',
    'weak-password': 'Use a password with at least 8 characters.',
    'too-many-requests': 'Too many attempts. Wait a moment and try again.',
    'network-request-failed': 'The network could not reach Firebase. Check your connection.',
  }
  return code && messages[code] ? messages[code] : errorText(error)
}

function isThemeName(value: string | null): value is ThemeName {
  return value !== null && THEME_OPTIONS.some((option) => option.value === value)
}

function getSavedTheme(): ThemeName {
  const savedTheme = window.localStorage.getItem('jdok-theme')
  return isThemeName(savedTheme) ? savedTheme : 'light'
}

function ThemePicker({ theme, onChange }: { theme: ThemeName; onChange: (theme: ThemeName) => void }) {
  const [open, setOpen] = useState(false)

  return (
    <div className="theme-picker">
      <button
        className="theme-trigger icon-button"
        type="button"
        aria-label={`Change theme, current theme ${theme}`}
        aria-haspopup="menu"
        aria-expanded={open}
        title="Change theme"
        onClick={() => setOpen((current) => !current)}
      >
        <Palette size={17} />
      </button>
      {open && (
        <div className="theme-menu" role="menu" aria-label="Choose a theme">
          {THEME_OPTIONS.map((option) => (
            <button
              className="theme-option"
              type="button"
              role="menuitemradio"
              aria-checked={theme === option.value}
              key={option.value}
              onClick={() => {
                onChange(option.value)
                setOpen(false)
              }}
            >
              <span className={`theme-swatch theme-swatch-${option.value}`} />
              <span>{option.label}</span>
              {theme === option.value && <Check size={15} />}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function AuthScreen({ theme, onThemeChange }: { theme: ThemeName; onThemeChange: (theme: ThemeName) => void }) {
  const [mode, setMode] = useState<'sign-in' | 'create'>('sign-in')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setBusy(true)

    try {
      const { auth, db } = requireFirebase()
      if (mode === 'create') {
        const credential = await createUserWithEmailAndPassword(auth, email.trim(), password)
        const displayName = name.trim() || email.split('@')[0]
        await updateProfile(credential.user, { displayName })
        await setDoc(doc(db, 'users', credential.user.uid), {
          uid: credential.user.uid,
          displayName,
          email: credential.user.email?.toLowerCase() ?? email.trim().toLowerCase(),
          createdAt: new Date(),
        })
      } else {
        await signInWithEmailAndPassword(auth, email.trim(), password)
      }
    } catch (submitError) {
      setError(authErrorText(submitError))
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="auth-page">
      <section className="auth-brand-side">
        <div className="auth-brand-row">
          <a className="brand auth-brand" href={import.meta.env.BASE_URL} aria-label="JDOK home">
            <span className="brand-mark"><MessageCircle size={21} strokeWidth={2.5} /></span>
            <span>jdok<span className="brand-period">.</span></span>
          </a>
          <ThemePicker theme={theme} onChange={onThemeChange} />
        </div>
        <div className="auth-promise">
          <span className="welcome-eyebrow"><span /> JUST THE PEOPLE YOU WANT</span>
          <h1>Good conversations.<br /><em>Nothing extra.</em></h1>
          <p>A quieter place to talk, share what matters, and keep the conversation focused.</p>
        </div>
        <div className="auth-brand-footer"><ShieldAlert size={14} /> Private beta — don't share sensitive information yet.</div>
      </section>
      <section className="auth-form-side">
        <div className="auth-card">
          <div className="dialog-icon"><LockKeyhole size={19} /></div>
          <span className="eyebrow">{mode === 'create' ? 'CREATE YOUR ACCOUNT' : 'WELCOME BACK'}</span>
          <h2>{mode === 'create' ? 'Join JDOK.' : 'Pick up where<br />you left off.'}</h2>
          <p className="dialog-description">Use your JDOK account. Google Drive is managed centrally by the app and is not connected to your personal Drive.</p>
          {!isFirebaseConfigured && <p className="form-error">Firebase settings are missing from this deployment. Add the <code>VITE_FIREBASE_*</code> values under GitHub repository Settings → Secrets and variables → Actions → Variables, then redeploy. For local development, copy <code>.env.example</code> to <code>.env.local</code>.</p>}
          <form className="dialog-form" onSubmit={submit}>
            {mode === 'create' && <label>Your name
              <input value={name} onChange={(event) => setName(event.target.value)} placeholder="How should we call you?" autoComplete="name" required />
            </label>}
            <label>Email
              <input value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" type="email" autoComplete="email" required />
            </label>
            <label>Password
              <input value={password} onChange={(event) => setPassword(event.target.value)} placeholder="At least 8 characters" type="password" autoComplete={mode === 'create' ? 'new-password' : 'current-password'} minLength={8} required />
            </label>
            {error && <p className="form-error" role="alert">{error}</p>}
            <button className="primary-button dialog-submit" type="submit" disabled={!isFirebaseConfigured || busy}>
              {busy ? 'Please wait…' : mode === 'create' ? 'Create account' : 'Sign in'} <ArrowUpRight size={16} />
            </button>
          </form>
          <p className="auth-switch">
            {mode === 'create' ? 'Already have an account?' : 'New to JDOK?'}
            <button onClick={() => { setError(''); setMode(mode === 'create' ? 'sign-in' : 'create') }}>
              {mode === 'create' ? 'Sign in' : 'Create an account'}
            </button>
          </p>
        </div>
      </section>
    </main>
  )
}

function AttachmentPreview({
  chatId,
  message,
  user,
}: {
  chatId: string
  message: ChatMessage
  user: User
}) {
  const [url, setUrl] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    let objectUrl = ''
    if (!message.fileId) return

    downloadFile(chatId, message.fileId, user)
      .then((blob) => {
        if (!active) return
        objectUrl = URL.createObjectURL(blob)
        setUrl(objectUrl)
      })
      .catch((downloadError: unknown) => {
        if (active) setError(errorText(downloadError))
      })

    return () => {
      active = false
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [chatId, message.fileId, user])

  if (error) return <span className="attachment-error">{error}</span>
  if (!url) return <span className="attachment-loading">Loading {message.fileName}…</span>

  if (message.mimeType?.startsWith('image/')) {
    return <img className="attachment-image" src={url} alt={message.fileName || 'Shared image'} />
  }
  if (message.mimeType?.startsWith('video/')) {
    return <video className="attachment-video" src={url} controls preload="metadata" />
  }
  return null
}

function RemoteAvatar({
  kind,
  resourceId,
  photoFileId,
  user,
  initial,
  label,
  className,
  onPhotoError,
}: {
  kind: 'profile' | 'group'
  resourceId: string
  photoFileId?: string
  user: User
  initial: string
  label: string
  className: string
  onPhotoError?: () => void
}) {
  const [loadedPhoto, setLoadedPhoto] = useState<{ key: string; url: string; error: boolean } | null>(null)
  const photoKey = `${kind}:${resourceId}:${photoFileId ?? ''}`
  const photo = loadedPhoto?.key === photoKey ? loadedPhoto : null

  useEffect(() => {
    if (!photoFileId) return
    let active = true
    let objectUrl = ''
    const loadPhoto = kind === 'profile'
      ? downloadProfilePhoto(resourceId, photoFileId, user)
      : downloadGroupPhoto(resourceId, photoFileId, user)
    loadPhoto.then((blob) => {
      if (!active) return
      objectUrl = URL.createObjectURL(blob)
      setLoadedPhoto({ key: photoKey, url: objectUrl, error: false })
    }).catch(() => {
      if (active) {
        setLoadedPhoto({ key: photoKey, url: '', error: true })
        onPhotoError?.()
      }
    })
    return () => {
      active = false
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [kind, onPhotoError, photoFileId, photoKey, resourceId, user])

  return (
    <span
      className={`avatar ${className}`}
      role="img"
      aria-label={photo?.error ? `${label} could not be loaded` : label}
      title={photo?.error ? `${label} photo could not be loaded` : label}
    >
      {photo?.url ? (
        <img
          src={photo.url}
          alt=""
          onError={() => {
            setLoadedPhoto({ key: photoKey, url: '', error: true })
            onPhotoError?.()
          }}
        />
      ) : initial}
    </span>
  )
}

function App() {
  const [theme, setTheme] = useState<ThemeName>(getSavedTheme)
  const [user, setUser] = useState<User | null>(null)
  const [authLoading, setAuthLoading] = useState(true)
  const [chats, setChats] = useState<Chat[]>([])
  const [activeChatId, setActiveChatId] = useState('')
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [search, setSearch] = useState('')
  const [draft, setDraft] = useState('')
  const [editingMessageId, setEditingMessageId] = useState('')
  const [chatTitle, setChatTitle] = useState('')
  const [groupNameDraft, setGroupNameDraft] = useState('')
  const [groupDescriptionDraft, setGroupDescriptionDraft] = useState('')
  const [userProfile, setUserProfile] = useState<UserProfile>({
    displayName: '',
    about: '',
    photoFileId: '',
    photoMimeType: '',
  })
  const [profileNameDraft, setProfileNameDraft] = useState('')
  const [profileAboutDraft, setProfileAboutDraft] = useState('')
  const [availableUsers, setAvailableUsers] = useState<ChatDirectoryUser[]>([])
  const [chatMembers, setChatMembers] = useState<ChatDirectoryUser[]>([])
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([])
  const [selectedAddMemberIds, setSelectedAddMemberIds] = useState<string[]>([])
  const [mentionedUids, setMentionedUids] = useState<string[]>([])
  const [memberSearch, setMemberSearch] = useState('')
  const [userSearch, setUserSearch] = useState('')
  const [loadingUsers, setLoadingUsers] = useState(false)
  const [loadingChatMembers, setLoadingChatMembers] = useState(false)
  const [savingGroup, setSavingGroup] = useState(false)
  const [savingProfile, setSavingProfile] = useState(false)
  const [profileError, setProfileError] = useState('')
  const [profileNotice, setProfileNotice] = useState('')
  const [directoryError, setDirectoryError] = useState('')
  const [showNewChat, setShowNewChat] = useState(false)
  const [showAbout, setShowAbout] = useState(false)
  const [showProfileSettings, setShowProfileSettings] = useState(false)
  const [showChatDetails, setShowChatDetails] = useState(false)
  const [showMentionPicker, setShowMentionPicker] = useState(false)
  const [showEmojiPicker, setShowEmojiPicker] = useState(false)
  const [featureNotice, setFeatureNotice] = useState('')
  const [pendingChat, setPendingChat] = useState<Chat | null>(null)
  const [busy, setBusy] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [pageError, setPageError] = useState('')
  const [chatError, setChatError] = useState('')
  const [mobileChatOpen, setMobileChatOpen] = useState(false)
  const hasAutoOpenedChatRef = useRef(false)
  const activeChatIdRef = useRef('')
  const pendingChatIdRef = useRef('')
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const draftInputRef = useRef<HTMLTextAreaElement>(null)
  const imageInputRef = useRef<HTMLInputElement>(null)
  const videoInputRef = useRef<HTMLInputElement>(null)
  const documentInputRef = useRef<HTMLInputElement>(null)
  const profilePhotoInputRef = useRef<HTMLInputElement>(null)
  const groupPhotoInputRef = useRef<HTMLInputElement>(null)
  const handleGroupPhotoLoadError = useCallback(() => {
    setChatError('The group photo could not be loaded. Try uploading it again.')
  }, [])

  function selectChat(chatId: string) {
    if (activeChatIdRef.current !== chatId) {
      setDraft('')
      setEditingMessageId('')
      setMentionedUids([])
      setShowMentionPicker(false)
      setShowEmojiPicker(false)
    }
    activeChatIdRef.current = chatId
    setActiveChatId(chatId)
  }

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    window.localStorage.setItem('jdok-theme', theme)
  }, [theme])

  useEffect(() => {
    if (!auth) {
      setAuthLoading(false)
      return
    }
    return onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser)
      setAuthLoading(false)
      setPageError('')
    }, (error) => {
      setPageError(error.message)
      setAuthLoading(false)
    })
  }, [])

  useEffect(() => {
    if (!user) {
      setUserProfile({ displayName: '', about: '', photoFileId: '', photoMimeType: '' })
      return
    }
    return subscribeToUserProfile(user.uid, setUserProfile, (error) => setPageError(error.message))
  }, [user])

  useEffect(() => {
    if (!user) {
      setChats([])
      selectChat('')
      setMobileChatOpen(false)
      hasAutoOpenedChatRef.current = false
      pendingChatIdRef.current = ''
      setPendingChat(null)
      return
    }
    return subscribeToChats(user.uid, (nextChats) => {
      setChats(nextChats)
      setPageError('')
      if (nextChats.length > 0 && !hasAutoOpenedChatRef.current) {
        hasAutoOpenedChatRef.current = true
        setMobileChatOpen(true)
      }
      const pendingChatId = pendingChatIdRef.current
      if (pendingChatId) {
        if (nextChats.some((chat) => chat.id === pendingChatId)) {
          pendingChatIdRef.current = ''
          setPendingChat(null)
        }
        selectChat(pendingChatId)
        return
      }
      const currentChatStillExists = activeChatIdRef.current
        && nextChats.some((chat) => chat.id === activeChatIdRef.current)
      selectChat(currentChatStillExists ? activeChatIdRef.current : nextChats[0]?.id ?? '')
    }, (error) => setPageError(error.message))
  }, [user])

  useEffect(() => {
    if (!activeChatId) {
      setMessages([])
      return
    }
    return subscribeToMessages(activeChatId, setMessages, (error) => setChatError(error.message))
  }, [activeChatId])

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [messages.length])

  useEffect(() => {
    const input = draftInputRef.current
    if (!input) return
    input.style.height = 'auto'
    input.style.height = `${Math.min(input.scrollHeight, 120)}px`
  }, [draft])

  const activeChat = chats.find((chat) => chat.id === activeChatId)
    ?? (pendingChat?.id === activeChatId ? pendingChat : null)
  const filteredChats = chats.filter((chat) => chat.title.toLocaleLowerCase().includes(search.toLocaleLowerCase()))
  const filteredUsers = availableUsers.filter((directoryUser) => {
    const searchTerm = userSearch.trim().toLocaleLowerCase()
    return !searchTerm
      || directoryUser.displayName.toLocaleLowerCase().includes(searchTerm)
      || directoryUser.email.toLocaleLowerCase().includes(searchTerm)
  })
  const isGroupChat = Boolean(activeChat && (activeChat.isGroup ?? activeChat.memberUids.length > 2))
  const isGroupCreator = Boolean(activeChat && activeChat.createdBy === user?.uid)
  const groupAdminUids = activeChat?.adminUids ?? []
  const isGroupAdmin = Boolean(isGroupChat && (isGroupCreator || groupAdminUids.includes(user?.uid ?? '')))
  const addableMembers = availableUsers.filter((directoryUser) =>
    !activeChat?.memberUids.includes(directoryUser.uid)
    && `${directoryUser.displayName} ${directoryUser.email}`.toLocaleLowerCase().includes(memberSearch.trim().toLocaleLowerCase()))

  async function openNewChat() {
    if (!user) return
    setChatError('')
    setDirectoryError('')
    setChatTitle('')
    setSelectedUserIds([])
    setUserSearch('')
    setAvailableUsers([])
    setShowNewChat(true)
    setLoadingUsers(true)
    try {
      setAvailableUsers(await listAvailableUsers(user.uid))
    } catch (error) {
      setDirectoryError(errorText(error))
    } finally {
      setLoadingUsers(false)
    }
  }

  function openProfileSettings() {
    if (!user) return
    setProfileNameDraft(userProfile.displayName || user.displayName || '')
    setProfileAboutDraft(userProfile.about)
    setProfileError('')
    setProfileNotice('')
    setShowProfileSettings(true)
  }

  async function saveProfileDetails() {
    if (!user || savingProfile) return
    const displayName = profileNameDraft.trim()
    const about = profileAboutDraft.trim()
    if (!displayName || displayName.length > 100) {
      setProfileError('Your name must be between 1 and 100 characters.')
      return
    }
    if (about.length > 200) {
      setProfileError('Your profile details must be 200 characters or fewer.')
      return
    }
    setSavingProfile(true)
    setProfileError('')
    setProfileNotice('')
    try {
      await updateProfile(user, { displayName })
      await updateUserProfile({ displayName, about }, user)
      setUserProfile((current) => ({ ...current, displayName, about }))
      setProfileNotice('Profile details saved.')
    } catch (error) {
      setProfileError(errorText(error))
    } finally {
      setSavingProfile(false)
    }
  }

  function validateAvatarFile(file: File) {
    if (!ALLOWED_AVATAR_TYPES.has(file.type)) return 'Choose a JPEG, PNG, or WebP image.'
    if (file.size > MAX_AVATAR_BYTES) return 'Profile and group photos must be 3 MB or smaller.'
    return ''
  }

  async function handleProfilePhotoSelected(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file || !user || savingProfile) return
    const validationError = validateAvatarFile(file)
    if (validationError) {
      setProfileError(validationError)
      return
    }
    setSavingProfile(true)
    setProfileError('')
    setProfileNotice('')
    try {
      const result = await uploadProfilePhoto(file, user)
      setUserProfile((current) => ({
        ...current,
        photoFileId: result.photoFileId,
        photoMimeType: file.type,
      }))
      setProfileNotice(result.cleanupWarning || 'Profile photo updated.')
    } catch (error) {
      setProfileError(errorText(error))
    } finally {
      setSavingProfile(false)
    }
  }

  async function clearProfilePhoto() {
    if (!user || savingProfile || !userProfile.photoFileId) return
    setSavingProfile(true)
    setProfileError('')
    setProfileNotice('')
    try {
      const result = await removeProfilePhoto(user)
      setUserProfile((current) => ({ ...current, photoFileId: '', photoMimeType: '' }))
      setProfileNotice(result.cleanupWarning || 'Profile photo removed.')
    } catch (error) {
      setProfileError(errorText(error))
    } finally {
      setSavingProfile(false)
    }
  }

  async function handleGroupPhotoSelected(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file || !activeChat || !user || savingGroup) return
    const validationError = validateAvatarFile(file)
    if (validationError) {
      setChatError(validationError)
      return
    }
    setSavingGroup(true)
    setChatError('')
    try {
      const result = await uploadGroupPhoto(activeChat.id, file, user)
      setChats((current) => current.map((chat) => chat.id === activeChat.id
        ? { ...chat, photoFileId: result.photoFileId, photoMimeType: file.type }
        : chat))
      setPendingChat((current) => current?.id === activeChat.id
        ? { ...current, photoFileId: result.photoFileId, photoMimeType: file.type }
        : current)
      if (result.cleanupWarning) setChatError(result.cleanupWarning)
    } catch (error) {
      setChatError(errorText(error))
    } finally {
      setSavingGroup(false)
    }
  }

  async function clearGroupPhoto() {
    if (!activeChat || !user || savingGroup || !activeChat.photoFileId) return
    setSavingGroup(true)
    setChatError('')
    try {
      const result = await removeGroupPhoto(activeChat.id, user)
      setChats((current) => current.map((chat) => chat.id === activeChat.id
        ? { ...chat, photoFileId: '', photoMimeType: '' }
        : chat))
      setPendingChat((current) => current?.id === activeChat.id
        ? { ...current, photoFileId: '', photoMimeType: '' }
        : current)
      if (result.cleanupWarning) setChatError(result.cleanupWarning)
    } catch (error) {
      setChatError(errorText(error))
    } finally {
      setSavingGroup(false)
    }
  }

  function toggleSelectedUser(uid: string) {
    const nextSelected = selectedUserIds.includes(uid)
      ? selectedUserIds.filter((selectedUid) => selectedUid !== uid)
      : [...selectedUserIds, uid]
    if (nextSelected.length > 29) {
      setDirectoryError('A conversation can include up to 29 invited people.')
      return
    }
    setDirectoryError('')
    if (nextSelected.length <= 1) setChatTitle('')
    setSelectedUserIds(nextSelected)
  }

  async function openChatDetails() {
    if (!activeChat || !user) return
    setShowChatDetails(true)
    setChatError('')
    setGroupNameDraft(activeChat.title)
    setGroupDescriptionDraft(activeChat.description ?? '')
    setSelectedAddMemberIds([])
    setMemberSearch('')
    setLoadingChatMembers(true)
    try {
      const [members, users] = await Promise.all([
        listChatMembers(activeChat.memberUids),
        listAvailableUsers(user.uid),
      ])
      setChatMembers(members)
      setAvailableUsers(users)
    } catch (error) {
      setChatError(errorText(error))
    } finally {
      setLoadingChatMembers(false)
    }
  }

  function toggleAddMember(uid: string) {
    setSelectedAddMemberIds((current) => current.includes(uid)
      ? current.filter((selectedUid) => selectedUid !== uid)
      : [...current, uid])
  }

  async function saveGroupDetails() {
    if (!activeChat || !user || !groupNameDraft.trim() || savingGroup) return
    const title = groupNameDraft.trim()
    const description = groupDescriptionDraft.trim()
    setSavingGroup(true)
    setChatError('')
    try {
      await updateChatDetails(activeChat.id, {
        title,
        description,
      }, user)
      setChats((current) => current.map((chat) => chat.id === activeChat.id
        ? { ...chat, title, description }
        : chat))
      setPendingChat((current) => current?.id === activeChat.id
        ? { ...current, title, description }
        : current)
    } catch (error) {
      setChatError(errorText(error))
    } finally {
      setSavingGroup(false)
    }
  }

  async function addMembersToGroup() {
    if (!activeChat || !user || !selectedAddMemberIds.length || savingGroup) return
    const emails = availableUsers
      .filter((directoryUser) => selectedAddMemberIds.includes(directoryUser.uid))
      .map((directoryUser) => directoryUser.email)
    setSavingGroup(true)
    setChatError('')
    try {
      const memberUids = await addChatMembers(activeChat.id, emails, user)
      setChats((current) => current.map((chat) => chat.id === activeChat.id
        ? { ...chat, memberUids, isGroup: memberUids.length > 2 }
        : chat))
      setPendingChat((current) => current?.id === activeChat.id
        ? { ...current, memberUids, isGroup: memberUids.length > 2 }
        : current)
      setChatMembers(await listChatMembers(memberUids))
      setSelectedAddMemberIds([])
      setMemberSearch('')
    } catch (error) {
      setChatError(errorText(error))
    } finally {
      setSavingGroup(false)
    }
  }

  async function removeMemberFromGroup(member: ChatDirectoryUser) {
    if (!activeChat || !user || savingGroup) return
    if (!window.confirm(`Remove ${member.displayName || member.email} from this group?`)) return
    setSavingGroup(true)
    setChatError('')
    try {
      await removeChatMember(activeChat.id, member.uid, user)
      setChats((current) => current.map((chat) => chat.id === activeChat.id
        ? { ...chat, memberUids: chat.memberUids.filter((uid) => uid !== member.uid) }
        : chat))
      setPendingChat((current) => current?.id === activeChat.id
        ? { ...current, memberUids: current.memberUids.filter((uid) => uid !== member.uid) }
        : current)
      setChatMembers((current) => current.filter((chatMember) => chatMember.uid !== member.uid))
    } catch (error) {
      setChatError(errorText(error))
    } finally {
      setSavingGroup(false)
    }
  }

  async function changeMemberAdmin(member: ChatDirectoryUser, admin: boolean) {
    if (!activeChat || !user || !isGroupCreator || savingGroup) return
    const verb = admin ? 'promote' : 'remove admin rights from'
    if (!window.confirm(`Are you sure you want to ${verb} ${member.displayName || member.email}?`)) return
    setSavingGroup(true)
    setChatError('')
    try {
      await setChatMemberAdmin(activeChat.id, member.uid, admin, user)
      setChats((current) => current.map((chat) => chat.id === activeChat.id
        ? {
            ...chat,
            adminUids: admin
              ? [...new Set([...(chat.adminUids ?? []), member.uid])]
              : (chat.adminUids ?? []).filter((uid) => uid !== member.uid),
          }
        : chat))
      setPendingChat((current) => current?.id === activeChat.id
        ? {
            ...current,
            adminUids: admin
              ? [...new Set([...(current.adminUids ?? []), member.uid])]
              : (current.adminUids ?? []).filter((uid) => uid !== member.uid),
          }
        : current)
    } catch (error) {
      setChatError(errorText(error))
    } finally {
      setSavingGroup(false)
    }
  }

  async function transferGroupOwnership(member: ChatDirectoryUser) {
    if (!activeChat || !user || !isGroupCreator || savingGroup) return
    if (!window.confirm(`Make ${member.displayName || member.email} the group creator? You will become an admin.`)) return
    setSavingGroup(true)
    setChatError('')
    try {
      await transferGroupCreator(activeChat.id, member.uid, user)
      setChats((current) => current.map((chat) => chat.id === activeChat.id
        ? {
            ...chat,
            createdBy: member.uid,
            adminUids: [...new Set([...(chat.adminUids ?? []), user.uid].filter((uid) => uid !== member.uid))],
          }
        : chat))
      setPendingChat((current) => current?.id === activeChat.id
        ? {
            ...current,
            createdBy: member.uid,
            adminUids: [...new Set([...(current.adminUids ?? []), user.uid].filter((uid) => uid !== member.uid))],
          }
        : current)
    } catch (error) {
      setChatError(errorText(error))
    } finally {
      setSavingGroup(false)
    }
  }

  async function leaveConversation() {
    if (!activeChat || !user || savingGroup) return
    if (!window.confirm('Leave and remove this conversation from your chat list?')) return
    setSavingGroup(true)
    setChatError('')
    try {
      await removeChatMember(activeChat.id, user.uid, user)
      pendingChatIdRef.current = ''
      selectChat('')
      setShowChatDetails(false)
    } catch (error) {
      setChatError(errorText(error))
    } finally {
      setSavingGroup(false)
    }
  }

  async function deleteGroupForEveryone() {
    if (!activeChat || !user || savingGroup) return
    if (!window.confirm('Delete this group for everyone? Members will lose access to the conversation and its messages. This does not remove previously uploaded files from the shared Google Drive.')) return
    setSavingGroup(true)
    setChatError('')
    try {
      await deleteChat(activeChat.id, user)
      pendingChatIdRef.current = ''
      selectChat('')
      setShowChatDetails(false)
    } catch (error) {
      setChatError(errorText(error))
    } finally {
      setSavingGroup(false)
    }
  }

  async function deleteOwnMessage(message: ChatMessage) {
    if (!activeChat || !user || busy) return
    if (!window.confirm('Delete this message for everyone in the conversation?')) return
    setBusy(true)
    setChatError('')
    try {
      await deleteMessage(activeChat, message, user)
    } catch (error) {
      setChatError(errorText(error))
    } finally {
      setBusy(false)
    }
  }

  function addMention(member: ChatDirectoryUser) {
    const mentionText = `@${member.displayName || member.email.split('@')[0]}`
    setDraft((current) => `${current}${current && !current.endsWith(' ') ? ' ' : ''}${mentionText} `)
    setMentionedUids((current) => current.includes(member.uid) ? current : [...current, member.uid])
  }

  async function toggleMentionPicker() {
    if (!activeChat || !user) return
    setShowEmojiPicker(false)
    if (!showMentionPicker) {
      try {
        setChatMembers(await listChatMembers(activeChat.memberUids))
      } catch (error) {
        setChatError(errorText(error))
        return
      }
    }
    setShowMentionPicker((current) => !current)
  }

  async function logout() {
    if (!auth) return
    setPageError('')
    try {
      await signOut(auth)
    } catch (error) {
      setPageError(errorText(error))
    }
  }

  async function startChat(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setChatError('')
    if (!user) {
      setChatError('Sign in to create a conversation.')
      return
    }
    const selectedUsers = availableUsers.filter((directoryUser) => selectedUserIds.includes(directoryUser.uid))
    if (!selectedUsers.length) {
      setChatError('Select at least one person to invite.')
      return
    }
    const isGroup = selectedUsers.length > 1
    const emails = selectedUsers.map((directoryUser) => directoryUser.email)
    if (isGroup && !chatTitle.trim()) {
      setChatError('Enter a name for this group.')
      return
    }
    const directChatTitle = selectedUsers[0].displayName.trim()
      || selectedUsers[0].email.split('@')[0]
      || 'JDOK member'
    const title = isGroup ? chatTitle.trim() : directChatTitle
    setBusy(true)
    try {
      const result = await createChat(title, emails, user)
      const newChatId = result.chatId
      const nextChat: Chat = {
        id: newChatId,
        title: result.title || title,
        createdBy: user.uid,
        memberUids: result.memberUids,
        isGroup,
      }
      pendingChatIdRef.current = newChatId
      setPendingChat(nextChat)
      setChatTitle('')
      setShowNewChat(false)
      selectChat(newChatId)
      setMobileChatOpen(true)
    } catch (error) {
      setChatError(errorText(error))
    } finally {
      setBusy(false)
    }
  }

  async function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!user || !activeChat || !draft.trim() || busy) return
    setChatError('')
    setBusy(true)
    try {
      if (editingMessageId) {
        const message = messages.find((current) => current.id === editingMessageId)
        if (!message) throw new Error('This message is no longer available to edit.')
        await editTextMessage(activeChat, message, user, draft)
        setEditingMessageId('')
      } else {
        const currentMentions = mentionedUids.filter((uid) => {
          const member = chatMembers.find((chatMember) => chatMember.uid === uid)
          const name = member?.displayName || member?.email.split('@')[0] || ''
          return name && draft.includes(`@${name}`)
        })
        await sendTextMessage(activeChat, user, draft.trim(), currentMentions)
      }
      setDraft('')
      setMentionedUids([])
      setShowEmojiPicker(false)
    } catch (error) {
      setChatError(errorText(error))
    } finally {
      setBusy(false)
    }
  }

  function insertDraftText(text: string) {
    const input = draftInputRef.current
    const start = input?.selectionStart ?? draft.length
    const end = input?.selectionEnd ?? draft.length
    const nextDraft = `${draft.slice(0, start)}${text}${draft.slice(end)}`
    setDraft(nextDraft)
    window.requestAnimationFrame(() => {
      if (!input) return
      input.focus()
      input.setSelectionRange(start + text.length, start + text.length)
    })
  }

  function handleDraftKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    event.preventDefault()
    event.currentTarget.form?.requestSubmit()
  }

  function startMessageEdit(message: ChatMessage) {
    setDraft(message.text ?? '')
    setEditingMessageId(message.id)
    setMentionedUids([])
    setShowMentionPicker(false)
    setShowEmojiPicker(false)
  }

  function cancelMessageEdit() {
    setDraft('')
    setEditingMessageId('')
  }

  async function handleFileSelected(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file || !activeChat || !user) return
    setChatError('')

    if (file.size > MAX_UPLOAD_BYTES) {
      setChatError(`Files must be 20 MB or smaller. This file is ${formatSize(file.size)}.`)
      return
    }
    const mimeType = mimeTypeForUpload(file)
    if (!ALLOWED_FILE_TYPES.has(mimeType)) {
      setChatError('This file type is not supported yet. Choose an image, MP4/WebM video, PDF, TXT, DOCX, or XLSX file.')
      return
    }

    setUploading(true)
    try {
      const uploaded: ChatFile = await uploadFile(activeChat.id, user, file)
      try {
        await sendFileMessage(activeChat, user, uploaded)
      } catch (messageError) {
        try {
          await removeFile(activeChat.id, uploaded.id, user)
        } catch (cleanupError) {
          throw new Error(`The upload completed, but its chat message failed and cleanup also failed: ${errorText(cleanupError)}`)
        }
        throw messageError
      }
    } catch (error) {
      setChatError(errorText(error))
    } finally {
      setUploading(false)
    }
  }

  async function downloadAttachment(message: ChatMessage) {
    if (!user || !activeChat || !message.fileId) return
    setChatError('')
    try {
      const blob = await downloadFile(activeChat.id, message.fileId, user)
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = message.fileName || 'jdok-file'
      anchor.click()
      URL.revokeObjectURL(url)
    } catch (error) {
      setChatError(errorText(error))
    }
  }

  if (!isFirebaseConfigured) {
    return <AuthScreen theme={theme} onThemeChange={setTheme} />
  }

  if (authLoading) {
    return <main className="loading-screen"><span className="brand-mark"><MessageCircle size={21} /></span><p>Opening JDOK…</p></main>
  }

  if (!user) return <AuthScreen theme={theme} onThemeChange={setTheme} />

  return (
    <main className="app-shell">
      <aside className={`sidebar ${mobileChatOpen ? 'sidebar-hidden-mobile' : ''}`}>
        <div className="sidebar-top">
          <a className="brand" href={import.meta.env.BASE_URL} aria-label="JDOK home">
            <span className="brand-mark"><MessageCircle size={21} strokeWidth={2.5} /></span>
            <span>jdok<span className="brand-period">.</span></span>
          </a>
          <ThemePicker theme={theme} onChange={setTheme} />
          <button className="icon-button subtle-button" type="button" aria-label="About JDOK" title="About JDOK" onClick={() => setShowAbout(true)}><MoreHorizontal size={20} /></button>
        </div>

        <div className="profile-card">
          <RemoteAvatar
            kind="profile"
            resourceId={user.uid}
            photoFileId={userProfile.photoFileId}
            user={user}
            initial={initials(userProfile.displayName || user.displayName || user.email || '')}
            label={`${userProfile.displayName || user.displayName || 'Your'} profile photo`}
            className="avatar-profile"
          />
          <div className="profile-copy">
            <strong>{userProfile.displayName || user.displayName || user.email || 'JDOK user'}</strong>
            <span><i className="status-dot connected" />Signed in</span>
          </div>
          <button className="icon-button subtle-button profile-action" type="button" aria-label="Edit profile" title="Edit profile" onClick={openProfileSettings}><Pencil size={16} /></button>
        </div>
        <input ref={profilePhotoInputRef} className="visually-hidden" type="file" accept="image/jpeg,image/png,image/webp" onChange={handleProfilePhotoSelected} />

        <div className="sidebar-heading">
          <div><span className="eyebrow">YOUR SPACE</span><h1>Messages</h1></div>
          <button className="new-chat-button" onClick={openNewChat} aria-label="Start a new chat" title="Start a new chat"><Plus size={19} /></button>
        </div>

        <label className="search-box">
          <Search size={16} />
          <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search conversations" aria-label="Search conversations" />
        </label>

        <div className="conversation-list">
          {filteredChats.length ? filteredChats.map((chat) => (
            <button className={`conversation-item ${chat.id === activeChatId ? 'selected' : ''}`} key={chat.id} onClick={() => { pendingChatIdRef.current = ''; selectChat(chat.id); setMobileChatOpen(true); setChatError('') }}>
              <RemoteAvatar
                kind="group"
                resourceId={chat.id}
                photoFileId={chat.photoFileId}
                user={user}
                initial={initials(chat.title)}
                label={`${chat.title} group photo`}
                className="avatar-room avatar-1"
              />
              <span className="conversation-copy">
                <span className="conversation-title-row"><strong>{chat.title}</strong><time>{formatTime(chat.lastMessageAt)}</time></span>
                <span className="conversation-preview">{chat.lastMessagePreview || 'Start a conversation'}</span>
              </span>
            </button>
          )) : (
            <div className="empty-list">
              <span className="empty-icon"><MessageCircle size={19} /></span>
              <strong>{search ? 'No matching chats' : 'No conversations yet'}</strong>
              <p>{search ? 'Try another search.' : 'Create a chat and invite people by their JDOK email.'}</p>
              {!search && <button className="text-button" onClick={openNewChat}>Start a chat <ArrowUpRight size={14} /></button>}
            </div>
          )}
        </div>

        <div className="sidebar-footer">
          <div className="privacy-note"><ShieldAlert size={16} /><span>Private beta<br /><small>Not E2EE yet</small></span></div>
          <button className="icon-button subtle-button" aria-label="Sign out" onClick={logout}><LogOut size={17} /></button>
        </div>
      </aside>

      <section className={`chat-area ${mobileChatOpen ? 'chat-area-open-mobile' : ''}`}>
        <header className="topbar">
          <div className="breadcrumb"><span className="breadcrumb-home">JDOK</span><span className="breadcrumb-slash">/</span><span>{activeChat?.title ?? 'Your messages'}</span></div>
          <div className="topbar-actions"><span className="secure-pill"><ShieldAlert size={13} /> Not E2EE yet</span></div>
        </header>
        {(chatError || pageError) && <p className="inline-error" role="alert">{chatError || pageError}</p>}

        {activeChat ? (
          <div className="conversation-view">
            <header className="chat-header">
              <button className="icon-button back-button" type="button" onClick={() => setMobileChatOpen(false)} aria-label="Back to conversations">←</button>
              <RemoteAvatar
                kind="group"
                resourceId={activeChat.id}
                photoFileId={activeChat.photoFileId}
                user={user}
                initial={initials(activeChat.title)}
                label={`${activeChat.title} group photo`}
                className="avatar-room avatar-chat"
              />
              <button className="chat-heading chat-members-button" type="button" onClick={openChatDetails} aria-label={`View ${activeChat.memberUids.length} conversation members`}>
                <h2>{activeChat.title}</h2>
                <span><UsersRound size={12} /> {activeChat.memberUids.length} member{activeChat.memberUids.length === 1 ? '' : 's'}</span>
              </button>
              <div className="chat-header-actions">
                <button className="icon-button call-action" type="button" aria-label="Voice call, coming soon" title="Voice calls are not available yet" onClick={() => setFeatureNotice('Voice calling is not available yet. JDOK needs a calling service before this can connect a call.')}><Phone size={18} /></button>
                <button className="icon-button call-action" type="button" aria-label="Video call, coming soon" title="Video calls are not available yet" onClick={() => setFeatureNotice('Video calling is not available yet. JDOK needs WebRTC signaling and a relay service before this can connect a call.')}><Video size={18} /></button>
                <button className="icon-button" type="button" aria-label="Conversation details" title="Conversation details" onClick={openChatDetails}><MoreHorizontal size={18} /></button>
              </div>
            </header>

            <div className="messages-scroll">
              <div className="date-divider"><span>Messages</span></div>
              {messages.length === 0 ? (
                <div className="conversation-empty"><span className="empty-lock"><MessageCircle size={20} /></span><h3>Start the conversation</h3><p>Send a message to everyone in this chat.</p></div>
              ) : messages.map((message) => {
                const own = message.senderId === user.uid
                return (
                  <div className={`message-row ${own ? 'message-own' : ''}`} key={message.id}>
                    {!own && <div className="avatar avatar-message">{initials(message.senderName || 'M')}</div>}
                    <div className="message-content">
                      {!own && <span className="message-author">{message.senderName || 'Member'}</span>}
                      <div className="message-bubble">
                        {message.type === 'text' ? <p>{message.text}</p> : (
                          <div className="file-attachment">
                            <span className="file-attachment-icon">{message.mimeType?.startsWith('image/') ? <Image size={18} /> : message.mimeType?.startsWith('video/') ? <Video size={18} /> : <FileText size={18} />}</span>
                            <span className="file-attachment-copy"><strong>{message.fileName || 'Shared file'}</strong><small>{message.size ? formatSize(message.size) : 'File'}</small></span>
                            <button className="icon-button" aria-label={`Download ${message.fileName || 'file'}`} title="Download" onClick={() => downloadAttachment(message)}><Download size={17} /></button>
                            {message.mimeType?.startsWith('image/') || message.mimeType?.startsWith('video/') ? <AttachmentPreview chatId={activeChat.id} message={message} user={user} /> : null}
                          </div>
                        )}
                        <span className="message-time">{formatTime(message.createdAt)}{own && <CheckCheck size={13} />}</span>
                        {message.editedAt && <span className="message-edited">(edited)</span>}
                        {message.mentions?.includes(user.uid) && <span className="mention-ping">You were pinged</span>}
                        {own && message.type === 'text' && <button className="message-edit" type="button" onClick={() => startMessageEdit(message)} disabled={busy} aria-label="Edit your message" title="Edit message"><Pencil size={13} /> Edit</button>}
                        {own && <button className="message-delete" type="button" onClick={() => deleteOwnMessage(message)} disabled={busy} aria-label="Delete your message" title="Delete for everyone"><Trash2 size={13} /> Delete</button>}
                      </div>
                    </div>
                  </div>
                )
              })}
              <div ref={messagesEndRef} />
            </div>

            <form className="composer" onSubmit={sendMessage}>
              <input ref={imageInputRef} className="visually-hidden" type="file" accept="image/jpeg,image/png,image/webp,image/gif" onChange={handleFileSelected} />
              <input ref={videoInputRef} className="visually-hidden" type="file" accept="video/mp4,video/webm" onChange={handleFileSelected} />
              <input ref={documentInputRef} className="visually-hidden" type="file" accept="application/pdf,text/plain,.docx,.xlsx" onChange={handleFileSelected} />
              <div className="composer-actions" aria-label="Share a file">
                <button className="composer-tool" type="button" onClick={() => imageInputRef.current?.click()} disabled={busy || uploading || Boolean(editingMessageId)} aria-label="Choose an image" title="Choose an image"><Image size={17} /><span>Photo</span></button>
                <button className="composer-tool" type="button" onClick={() => videoInputRef.current?.click()} disabled={busy || uploading || Boolean(editingMessageId)} aria-label="Choose a video" title="Choose a video"><Video size={17} /><span>Video</span></button>
                <button className="composer-tool" type="button" onClick={() => documentInputRef.current?.click()} disabled={busy || uploading || Boolean(editingMessageId)} aria-label="Choose a document" title="Choose a document"><FileText size={17} /><span>Document</span></button>
                {uploading && <span className="upload-status" role="status">Uploading…</span>}
              </div>
              {editingMessageId && <div className="editing-banner"><span>Editing message</span><button type="button" onClick={cancelMessageEdit} disabled={busy}><X size={14} /> Cancel</button></div>}
              <div className="message-entry">
                {!editingMessageId && isGroupChat && <button
                  className={`mention-trigger ${showMentionPicker ? 'mention-trigger-active' : ''}`}
                  type="button"
                  aria-label="Ping a group member"
                  title="Ping a group member with an @mention"
                  onClick={toggleMentionPicker}
                >@</button>}
                <button
                  className={`composer-insert-button ${showEmojiPicker ? 'composer-insert-button-active' : ''}`}
                  type="button"
                  aria-label="Choose an emoji"
                  aria-expanded={showEmojiPicker}
                  aria-controls="message-emoji-picker"
                  title="Choose an emoji"
                  onClick={() => {
                    setShowMentionPicker(false)
                    setShowEmojiPicker((current) => !current)
                  }}
                  disabled={uploading}
                ><Smile size={17} /></button>
                <textarea
                  ref={draftInputRef}
                  rows={1}
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={handleDraftKeyDown}
                  placeholder={editingMessageId ? 'Edit your message…' : uploading ? 'Uploading file…' : 'Write a message…'}
                  aria-label={editingMessageId ? 'Edit your message' : 'Write a message'}
                  maxLength={4000}
                  disabled={uploading}
                />
                <button
                  className="composer-insert-button mobile-newline-button"
                  type="button"
                  aria-label="Insert a new line"
                  title="Insert a new line"
                  onClick={() => insertDraftText('\n')}
                  disabled={uploading}
                ><CornerDownLeft size={17} /></button>
                <button className="send-button" type="submit" disabled={!draft.trim() || busy || uploading} aria-label={editingMessageId ? 'Save edited message' : 'Send message'} title={editingMessageId ? 'Save edit' : 'Send message'}>{editingMessageId ? <Check size={17} /> : <Send size={17} />}</button>
              </div>
              {showEmojiPicker && (
                <div className="emoji-picker" id="message-emoji-picker" role="group" aria-label="Choose an emoji">
                  {MESSAGE_EMOJIS.map(({ emoji, label }) => (
                    <button
                      key={label}
                      type="button"
                      aria-label={`Insert ${label}`}
                      title={label}
                      onClick={() => {
                        insertDraftText(emoji)
                        setShowEmojiPicker(false)
                      }}
                    >{emoji}</button>
                  ))}
                </div>
              )}
              {showMentionPicker && isGroupChat && !editingMessageId && (
                <div className="mention-picker" role="group" aria-label="Choose a member to ping">
                  <span>Ping a member</span>
                  {chatMembers.filter((member) => member.uid !== user.uid).map((member) => (
                    <button key={member.uid} type="button" onClick={() => addMention(member)}>
                      @{member.displayName || member.email.split('@')[0]}
                    </button>
                  ))}
                </div>
              )}
            </form>
            <div className="composer-note">Messages and files are not end-to-end encrypted yet. Use test data only.</div>
          </div>
        ) : (
          <div className="welcome-view">
            {chats.length > 0 ? (
              <>
                <span className="welcome-eyebrow"><span /> YOUR CONVERSATIONS</span>
                <h2>Select a chat.</h2>
                <p className="welcome-copy">Open a conversation from the list to see messages and use the text and file-sharing controls.</p>
                {mobileChatOpen && <button className="text-button" onClick={() => setMobileChatOpen(false)}>Back to conversations</button>}
              </>
            ) : (
              <>
                <div className="welcome-art">
                  <div className="orbit orbit-one" /><div className="orbit orbit-two" />
                  <div className="welcome-chat-card card-back"><span className="mini-avatar mini-purple">J</span><span className="skeleton-line line-long" /><span className="skeleton-line line-short" /></div>
                  <div className="welcome-chat-card card-front"><div className="mini-card-top"><span className="mini-avatar mini-lime">M</span><span className="skeleton-line line-name" /><span className="mini-dot" /></div><div className="mock-bubble mock-left" /><div className="mock-bubble mock-right" /><div className="mock-bubble mock-left mock-small" /></div>
                  <span className="float-lock"><LockKeyhole size={18} /></span>
                </div>
                <span className="welcome-eyebrow"><span /> JUST FOR CONVERSATION</span>
                <h2>Good conversations.<br /><em>Nothing extra.</em></h2>
                <p className="welcome-copy">A quieter place to talk, share what matters, and keep the conversation focused.</p>
                <button className="primary-button" onClick={openNewChat}>Start a conversation <Plus size={17} /></button>
                <div className="welcome-trust"><span><UsersRound size={15} /> Firebase-powered chats</span><span className="trust-divider" /><span>Private beta</span></div>
              </>
            )}
          </div>
        )}
      </section>

      {showNewChat && (
        <div className="modal-backdrop" role="presentation">
          <section className="dialog-card room-dialog" role="dialog" aria-modal="true" aria-labelledby="room-title">
            <button className="dialog-close icon-button" type="button" onClick={() => setShowNewChat(false)} aria-label="Close">×</button>
            <div className="dialog-icon"><UsersRound size={19} /></div>
            <span className="eyebrow">NEW CONVERSATION</span>
            <h2 id="room-title">Make a little<br />space to talk.</h2>
            <p className="dialog-description">Choose one person to start a direct chat, or select multiple people to create a named group.</p>
            <form className="dialog-form" onSubmit={startChat}>
              {selectedUserIds.length > 1 && (
                <label htmlFor="group-chat-name">Group name
                  <input id="group-chat-name" value={chatTitle} onChange={(event) => setChatTitle(event.target.value)} placeholder="Weekend plans" required maxLength={70} />
                </label>
              )}
              <label>Find people<input value={userSearch} onChange={(event) => setUserSearch(event.target.value)} placeholder="Search by name or email" autoComplete="off" /></label>
              <div className="directory-summary" aria-live="polite">
                {selectedUserIds.length
                  ? selectedUserIds.length === 1
                    ? `${availableUsers.find((directoryUser) => directoryUser.uid === selectedUserIds[0])?.displayName || 'One person'} selected — this will start a direct chat.`
                    : `${selectedUserIds.length} people selected for a group`
                  : 'Select at least one person to invite'}
              </div>
              <div className="user-picker" aria-label="Available JDOK users">
                {loadingUsers ? <p className="directory-empty" role="status">Loading JDOK users…</p>
                  : directoryError ? <p className="form-error" role="alert">{directoryError}</p>
                    : filteredUsers.length ? filteredUsers.map((directoryUser) => {
                      const selected = selectedUserIds.includes(directoryUser.uid)
                      return (
                        <button
                          className={`user-option ${selected ? 'user-option-selected' : ''}`}
                          type="button"
                          key={directoryUser.uid}
                          aria-pressed={selected}
                          onClick={() => toggleSelectedUser(directoryUser.uid)}
                        >
                          <RemoteAvatar
                            kind="profile"
                            resourceId={directoryUser.uid}
                            photoFileId={directoryUser.photoFileId}
                            user={user}
                            initial={initials(directoryUser.displayName || directoryUser.email)}
                            label={`${directoryUser.displayName || 'JDOK user'} profile photo`}
                            className="user-option-avatar"
                          />
                          <span className="user-option-copy"><strong>{directoryUser.displayName || 'JDOK user'}</strong><small>{directoryUser.email}</small></span>
                          <span className="user-option-check" aria-hidden="true">{selected && <Check size={15} />}</span>
                        </button>
                      )
                    })
                      : <p className="directory-empty">{availableUsers.length ? 'No users match that search.' : 'No other JDOK users are available yet.'}</p>}
              </div>
              {chatError && <p className="form-error" role="alert">{chatError}</p>}
              <button className="primary-button dialog-submit" type="submit" disabled={busy || loadingUsers || selectedUserIds.length === 0 || (selectedUserIds.length > 1 && !chatTitle.trim())}>
                {busy ? 'Starting…' : selectedUserIds.length > 1 ? 'Create group' : 'Start chat'} <ArrowUpRight size={16} />
              </button>
            </form>
            <p className="dialog-footnote"><ShieldAlert size={14} /> This beta does not provide end-to-end encryption.</p>
          </section>
        </div>
      )}

      {showProfileSettings && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setShowProfileSettings(false)
        }}>
          <section className="dialog-card profile-settings-card" role="dialog" aria-modal="true" aria-labelledby="profile-settings-title">
            <button className="dialog-close icon-button" type="button" onClick={() => setShowProfileSettings(false)} aria-label="Close">×</button>
            <div className="dialog-icon"><UserRound size={19} /></div>
            <span className="eyebrow">YOUR ACCOUNT</span>
            <h2 id="profile-settings-title">Edit profile.</h2>
            <div className="profile-photo-editor">
              <RemoteAvatar
                kind="profile"
                resourceId={user.uid}
                photoFileId={userProfile.photoFileId}
                user={user}
                initial={initials(userProfile.displayName || user.displayName || user.email || '')}
                label="Your profile photo"
                className="profile-photo-preview"
              />
              <div className="profile-photo-actions">
                <button className="primary-button" type="button" onClick={() => profilePhotoInputRef.current?.click()} disabled={savingProfile}>
                  <Camera size={15} /> {userProfile.photoFileId ? 'Change photo' : 'Add profile photo'}
                </button>
                {userProfile.photoFileId && <button className="text-button" type="button" onClick={clearProfilePhoto} disabled={savingProfile}>Remove photo</button>}
              </div>
            </div>
            <div className="dialog-form profile-details-form">
              <label htmlFor="profile-display-name">Display name
                <input id="profile-display-name" value={profileNameDraft} onChange={(event) => setProfileNameDraft(event.target.value)} maxLength={100} autoComplete="name" />
              </label>
              <label htmlFor="profile-about">About
                <textarea id="profile-about" value={profileAboutDraft} onChange={(event) => setProfileAboutDraft(event.target.value)} maxLength={200} placeholder="A short note about you" />
              </label>
              {profileError && <p className="form-error" role="alert">{profileError}</p>}
              {profileNotice && <p className="form-success" role="status">{profileNotice}</p>}
              <button className="primary-button dialog-submit" type="button" onClick={saveProfileDetails} disabled={savingProfile || !profileNameDraft.trim()}>
                {savingProfile ? 'Saving…' : 'Save profile'}
              </button>
            </div>
            <p className="dialog-footnote">Profile photos are stored in the shared Google Drive and are visible to signed-in JDOK users.</p>
          </section>
        </div>
      )}

      {showAbout && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setShowAbout(false)
        }}>
          <section className="dialog-card" role="dialog" aria-modal="true" aria-labelledby="about-title">
            <button className="dialog-close icon-button" type="button" onClick={() => setShowAbout(false)} aria-label="Close">×</button>
            <div className="dialog-icon"><MessageCircle size={19} /></div>
            <span className="eyebrow">ACCOUNT & PRIVACY</span>
            <h2 id="about-title">About JDOK.</h2>
            <p className="dialog-description">Signed in as {user.displayName || user.email || 'JDOK user'}{user.email && user.displayName ? ` (${user.email})` : ''}.</p>
            <p className="dialog-footnote"><ShieldAlert size={14} /> JDOK is a private beta. Messages and files are not end-to-end encrypted. Audio and video calls are not available.</p>
            <button className="primary-button dialog-submit" type="button" onClick={logout}>Sign out <LogOut size={16} /></button>
          </section>
        </div>
      )}

      {showChatDetails && activeChat && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setShowChatDetails(false)
        }}>
          <section className="dialog-card chat-details-card" role="dialog" aria-modal="true" aria-labelledby="chat-details-title">
            <button className="dialog-close icon-button" type="button" onClick={() => setShowChatDetails(false)} aria-label="Close">×</button>
            <div className="dialog-icon"><UsersRound size={19} /></div>
            <span className="eyebrow">{isGroupChat ? 'GROUP DETAILS' : 'CONVERSATION DETAILS'}</span>
            <h2 id="chat-details-title">{activeChat.title}</h2>
            {isGroupChat && (
              <>
                <input ref={groupPhotoInputRef} className="visually-hidden" type="file" accept="image/jpeg,image/png,image/webp" onChange={handleGroupPhotoSelected} />
                <div className="group-photo-editor">
                  <RemoteAvatar
                    kind="group"
                    resourceId={activeChat.id}
                    photoFileId={activeChat.photoFileId}
                    user={user}
                    initial={initials(activeChat.title)}
                    label={`${activeChat.title} group photo`}
                    className="group-photo-preview"
                    onPhotoError={handleGroupPhotoLoadError}
                  />
                  {isGroupAdmin && (
                    <div className="group-photo-actions">
                      <button className="secondary-button" type="button" onClick={() => groupPhotoInputRef.current?.click()} disabled={savingGroup}>
                        <Camera size={15} /> {savingGroup ? 'Saving group photo…' : activeChat.photoFileId ? 'Change group photo' : 'Set group photo'}
                      </button>
                      {activeChat.photoFileId && <button className="text-button" type="button" onClick={clearGroupPhoto} disabled={savingGroup}>Remove photo</button>}
                    </div>
                  )}
                </div>
              </>
            )}
            {isGroupChat && isGroupAdmin && (
              <div className="group-edit-section">
                <label className="dialog-form-label" htmlFor="group-name">Change group name</label>
                <div className="group-edit-row">
                  <input id="group-name" value={groupNameDraft} onChange={(event) => setGroupNameDraft(event.target.value)} maxLength={70} />
                </div>
                <label className="dialog-form-label group-description-label" htmlFor="group-description">Group details</label>
                <textarea id="group-description" className="group-description-input" value={groupDescriptionDraft} onChange={(event) => setGroupDescriptionDraft(event.target.value)} maxLength={500} placeholder="What is this group about?" />
                <button className="primary-button group-save-button" type="button" onClick={saveGroupDetails} disabled={savingGroup || !groupNameDraft.trim() || (groupNameDraft.trim() === activeChat.title && groupDescriptionDraft.trim() === (activeChat.description ?? ''))}>Save group details</button>
              </div>
            )}
            <p className="dialog-description">{activeChat.memberUids.length} member{activeChat.memberUids.length === 1 ? '' : 's'}{isGroupCreator ? ' · You are the group creator' : isGroupAdmin ? ' · You are an admin' : ''}</p>
            {isGroupChat && activeChat.description && <p className="group-description-text">{activeChat.description}</p>}
            {chatError && <p className="form-error" role="alert">{chatError}</p>}
            <div className="group-member-list" aria-label="Conversation members">
              {loadingChatMembers ? <p className="directory-empty">Loading members…</p> : chatMembers.map((member) => (
                <div className="group-member-row" key={member.uid}>
                  <RemoteAvatar
                    kind="profile"
                    resourceId={member.uid}
                    photoFileId={member.photoFileId}
                    user={user}
                    initial={initials(member.displayName || member.email || 'M')}
                    label={`${member.displayName || 'Member'} profile photo`}
                    className="user-option-avatar"
                  />
                  <span className="user-option-copy">
                    <strong>{member.displayName || 'JDOK member'}{member.uid === activeChat.createdBy ? ' · Creator' : groupAdminUids.includes(member.uid) ? ' · Admin' : ''}</strong>
                    <small>{member.email}</small>
                    {member.about && <small>{member.about}</small>}
                  </span>
                  {isGroupChat && isGroupCreator && member.uid !== user.uid && (
                    <div className="group-member-actions">
                      <button className="icon-button member-role-button" type="button" onClick={() => changeMemberAdmin(member, !groupAdminUids.includes(member.uid))} disabled={savingGroup} aria-label={`${groupAdminUids.includes(member.uid) ? 'Remove admin role from' : 'Make'} ${member.displayName || member.email}`} title={groupAdminUids.includes(member.uid) ? 'Remove admin role' : 'Make admin'}>
                        <ShieldCheck size={15} />
                      </button>
                      <button className="icon-button member-role-button creator-transfer-button" type="button" onClick={() => transferGroupOwnership(member)} disabled={savingGroup} aria-label={`Make ${member.displayName || member.email} the group creator`} title="Transfer group ownership">
                        <Crown size={15} />
                      </button>
                    </div>
                  )}
                  {isGroupChat && isGroupAdmin && member.uid !== user.uid && member.uid !== activeChat.createdBy && (isGroupCreator || !groupAdminUids.includes(member.uid)) && (
                    <button className="icon-button member-remove-button" type="button" onClick={() => removeMemberFromGroup(member)} disabled={savingGroup} aria-label={`Remove ${member.displayName || member.email}`} title="Remove from group"><Trash2 size={15} /></button>
                  )}
                </div>
              ))}
            </div>
            {isGroupChat && isGroupAdmin && (
              <div className="group-edit-section">
                <label className="dialog-form-label" htmlFor="group-member-search">Add people</label>
                <input id="group-member-search" className="group-member-search" value={memberSearch} onChange={(event) => setMemberSearch(event.target.value)} placeholder="Search by name or email" />
                <div className="group-add-picker">
                  {addableMembers.length ? addableMembers.map((member) => {
                    const selected = selectedAddMemberIds.includes(member.uid)
                    return (
                      <button className={`group-add-option ${selected ? 'group-add-option-selected' : ''}`} key={member.uid} type="button" onClick={() => toggleAddMember(member.uid)}>
                        <RemoteAvatar
                          kind="profile"
                          resourceId={member.uid}
                          photoFileId={member.photoFileId}
                          user={user}
                          initial={initials(member.displayName || member.email)}
                          label={`${member.displayName || 'JDOK member'} profile photo`}
                          className="user-option-avatar"
                        />
                        <span className="user-option-copy"><strong>{member.displayName || 'JDOK member'}</strong><small>{member.email}</small></span>
                        <Check size={16} />
                      </button>
                    )
                  }) : <p className="directory-empty">No more matching users.</p>}
                </div>
                <button className="primary-button group-add-button" type="button" onClick={addMembersToGroup} disabled={savingGroup || selectedAddMemberIds.length === 0}>
                  <UserPlus size={15} /> Add selected members
                </button>
              </div>
            )}
            <p className="dialog-footnote">{isGroupChat
              ? 'Use @ in a message to ping a member in the conversation. These are in-chat mentions, not push notifications.'
              : 'Conversation members can be viewed here.'}</p>
            <div className="group-danger-actions">
              <button className="danger-outline-button" type="button" onClick={leaveConversation} disabled={savingGroup}>
                {isGroupChat ? 'Leave group' : 'Delete conversation for me'}
              </button>
              {isGroupChat && isGroupCreator && (
                <button className="danger-button" type="button" onClick={deleteGroupForEveryone} disabled={savingGroup}>
                  Delete group for everyone
                </button>
              )}
            </div>
          </section>
        </div>
      )}

      {featureNotice && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setFeatureNotice('')
        }}>
          <section className="dialog-card" role="dialog" aria-modal="true" aria-labelledby="feature-notice-title">
            <button className="dialog-close icon-button" type="button" onClick={() => setFeatureNotice('')} aria-label="Close">×</button>
            <div className="dialog-icon"><Phone size={19} /></div>
            <span className="eyebrow">COMING LATER</span>
            <h2 id="feature-notice-title">Calling is not ready.</h2>
            <p className="dialog-description">{featureNotice}</p>
            <p className="dialog-footnote"><ShieldAlert size={14} /> This button does not start or record a call.</p>
          </section>
        </div>
      )}
    </main>
  )
}

export default App
