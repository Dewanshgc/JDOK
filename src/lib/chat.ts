import {
  collection,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  writeBatch,
  where,
  type DocumentData,
  type QuerySnapshot,
  type Timestamp,
} from 'firebase/firestore'
import type { User } from 'firebase/auth'
import { apiBaseUrl, requireFirebase } from './firebase'

export interface Chat {
  id: string
  title: string
  description?: string
  createdBy: string
  memberUids: string[]
  adminUids?: string[]
  photoFileId?: string
  photoMimeType?: string
  isGroup?: boolean
  updatedAt?: Timestamp
  lastMessagePreview?: string
  lastMessageAt?: Timestamp
}

export interface ChatMessage {
  id: string
  senderId: string
  senderName: string
  type: 'text' | 'file'
  text?: string
  fileId?: string
  fileName?: string
  mimeType?: string
  size?: number
  mentions?: string[]
  createdAt?: Timestamp
  editedAt?: Timestamp
}

export interface ChatFile {
  id: string
  name: string
  mimeType: string
  size: number
}

export interface ChatDirectoryUser {
  uid: string
  displayName: string
  email: string
  about?: string
  photoFileId?: string
  photoMimeType?: string
}

export interface UserProfile {
  displayName: string
  about: string
  photoFileId: string
  photoMimeType: string
}

function chatsFromSnapshot(snapshot: QuerySnapshot<DocumentData>): Chat[] {
  return snapshot.docs.map((chatDoc) => {
    const data = chatDoc.data()
    return {
      id: chatDoc.id,
      ...data,
      photoFileId: typeof data.groupPhotoFileId === 'string' ? data.groupPhotoFileId : '',
      photoMimeType: typeof data.groupPhotoMimeType === 'string' ? data.groupPhotoMimeType : '',
    }
  }) as Chat[]
}

function messagesFromSnapshot(snapshot: QuerySnapshot<DocumentData>): ChatMessage[] {
  return snapshot.docs.map((messageDoc) => ({
    id: messageDoc.id,
    ...messageDoc.data(),
  })) as ChatMessage[]
}

export function subscribeToChats(
  uid: string,
  onChange: (chats: Chat[]) => void,
  onError: (error: Error) => void,
) {
  const { db } = requireFirebase()
  const chatsQuery = query(
    collection(db, 'chats'),
    where('memberUids', 'array-contains', uid),
    orderBy('updatedAt', 'desc'),
  )

  return onSnapshot(chatsQuery, (snapshot) => {
    onChange(chatsFromSnapshot(snapshot))
  }, (error) => onError(error))
}

export function subscribeToMessages(
  chatId: string,
  onChange: (messages: ChatMessage[]) => void,
  onError: (error: Error) => void,
) {
  const { db } = requireFirebase()
  const messagesQuery = query(
    collection(db, 'chats', chatId, 'messages'),
    orderBy('createdAt', 'asc'),
  )

  return onSnapshot(messagesQuery, (snapshot) => {
    onChange(messagesFromSnapshot(snapshot))
  }, (error) => onError(error))
}

export async function listAvailableUsers(currentUid: string): Promise<ChatDirectoryUser[]> {
  const { db } = requireFirebase()
  const snapshot = await getDocs(collection(db, 'users'))
  return snapshot.docs
    .map((userDoc) => ({
      uid: userDoc.id,
      displayName: typeof userDoc.data().displayName === 'string' ? userDoc.data().displayName : '',
      email: typeof userDoc.data().email === 'string' ? userDoc.data().email : '',
      about: typeof userDoc.data().about === 'string' ? userDoc.data().about : '',
      photoFileId: typeof userDoc.data().photoFileId === 'string' ? userDoc.data().photoFileId : '',
      photoMimeType: typeof userDoc.data().photoMimeType === 'string' ? userDoc.data().photoMimeType : '',
    }))
    .filter((directoryUser) => directoryUser.uid !== currentUid && directoryUser.email)
    .sort((left, right) => left.displayName.localeCompare(right.displayName))
}

export async function listChatMembers(memberUids: string[]): Promise<ChatDirectoryUser[]> {
  const { db } = requireFirebase()
  const snapshot = await getDocs(collection(db, 'users'))
  const membersByUid = new Map(snapshot.docs.map((userDoc) => {
    const data = userDoc.data()
    return [userDoc.id, {
      uid: userDoc.id,
      displayName: typeof data.displayName === 'string' ? data.displayName : '',
      email: typeof data.email === 'string' ? data.email : '',
      about: typeof data.about === 'string' ? data.about : '',
      photoFileId: typeof data.photoFileId === 'string' ? data.photoFileId : '',
      photoMimeType: typeof data.photoMimeType === 'string' ? data.photoMimeType : '',
    }]
  }))
  return memberUids.map((uid) => membersByUid.get(uid) ?? {
    uid,
    displayName: 'JDOK member',
    email: '',
  })
}

export function subscribeToUserProfile(
  uid: string,
  onChange: (profile: UserProfile) => void,
  onError: (error: Error) => void,
) {
  const { db } = requireFirebase()
  return onSnapshot(doc(db, 'users', uid), (snapshot) => {
    const data = snapshot.data() ?? {}
    onChange({
      displayName: typeof data.displayName === 'string' ? data.displayName : '',
      about: typeof data.about === 'string' ? data.about : '',
      photoFileId: typeof data.photoFileId === 'string' ? data.photoFileId : '',
      photoMimeType: typeof data.photoMimeType === 'string' ? data.photoMimeType : '',
    })
  }, onError)
}

async function chatApiRequest<T>(
  path: string,
  user: User,
  init: RequestInit = {},
): Promise<T> {
  if (!apiBaseUrl) throw new Error('VITE_API_BASE_URL is missing from configuration.')
  const token = await getIdToken(user)
  const response = await fetch(`${apiBaseUrl}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...init.headers,
    },
  })
  const result = response.status === 204 ? undefined : await response.json() as { error?: string } & T
  if (!response.ok) {
    const error = response.status === 404 && result?.error === 'API route not found.'
      ? 'This deployed JDOK API is missing the conversation-management route. Run the Deploy JDOK workflow with the latest code, then try again.'
      : result?.error || `JDOK request failed (${response.status}).`
    throw new Error(error)
  }
  return result as T
}

export async function createChat(title: string | undefined, memberEmails: string[], user: User) {
  const result = await chatApiRequest<{ chatId?: string; title?: string; memberUids?: string[] }>(
    '/chats',
    user,
    { method: 'POST', body: JSON.stringify({ title, memberEmails }) },
  )
  if (!result.chatId) throw new Error('Chat creation did not return a chat ID.')
  return {
    chatId: result.chatId,
    title: result.title ?? title,
    memberUids: result.memberUids ?? [user.uid],
  }
}

export async function renameChat(chatId: string, title: string, user: User) {
  await updateChatDetails(chatId, { title }, user)
}

export async function updateChatDetails(
  chatId: string,
  details: { title: string; description?: string },
  user: User,
) {
  await chatApiRequest(`/chats/${encodeURIComponent(chatId)}`, user, {
    method: 'PATCH',
    body: JSON.stringify(details),
  })
}

export async function addChatMembers(chatId: string, memberEmails: string[], user: User) {
  const result = await chatApiRequest<{ memberUids?: string[] }>(`/chats/${encodeURIComponent(chatId)}/members`, user, {
    method: 'POST',
    body: JSON.stringify({ memberEmails }),
  })
  return result.memberUids ?? []
}

export async function removeChatMember(chatId: string, memberUid: string, user: User) {
  await chatApiRequest(
    `/chats/${encodeURIComponent(chatId)}/members/${encodeURIComponent(memberUid)}`,
    user,
    { method: 'DELETE' },
  )
}

export async function setChatMemberAdmin(chatId: string, memberUid: string, admin: boolean, user: User) {
  await chatApiRequest(
    `/chats/${encodeURIComponent(chatId)}/members/${encodeURIComponent(memberUid)}`,
    user,
    { method: 'PATCH', body: JSON.stringify({ admin }) },
  )
}

export async function transferGroupCreator(chatId: string, memberUid: string, user: User) {
  await chatApiRequest(`/chats/${encodeURIComponent(chatId)}/creator`, user, {
    method: 'POST',
    body: JSON.stringify({ memberUid }),
  })
}

export async function deleteChat(chatId: string, user: User) {
  await chatApiRequest(`/chats/${encodeURIComponent(chatId)}`, user, { method: 'DELETE' })
}

export async function updateUserProfile(
  details: { displayName: string; about: string },
  user: User,
) {
  await chatApiRequest('/profile', user, {
    method: 'PATCH',
    body: JSON.stringify(details),
  })
}

export async function uploadProfilePhoto(file: File, user: User) {
  return chatApiRequest<{ photoFileId: string; cleanupWarning?: string }>('/profile/photo', user, {
    method: 'POST',
    body: file,
    headers: { 'Content-Type': file.type },
  })
}

export async function removeProfilePhoto(user: User) {
  return chatApiRequest<{ cleanupWarning?: string }>('/profile/photo', user, { method: 'DELETE' })
}

export async function uploadGroupPhoto(chatId: string, file: File, user: User) {
  return chatApiRequest<{ photoFileId: string; cleanupWarning?: string }>(
    `/chats/${encodeURIComponent(chatId)}/photo`,
    user,
    { method: 'POST', body: file, headers: { 'Content-Type': file.type } },
  )
}

export async function removeGroupPhoto(chatId: string, user: User) {
  return chatApiRequest<{ cleanupWarning?: string }>(
    `/chats/${encodeURIComponent(chatId)}/photo`,
    user,
    { method: 'DELETE' },
  )
}

async function downloadAvatar(path: string, user: User) {
  if (!apiBaseUrl) throw new Error('VITE_API_BASE_URL is missing from configuration.')
  const token = await getIdToken(user)
  const response = await fetch(`${apiBaseUrl}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  if (!response.ok) {
    const result = await response.json() as { error?: string }
    throw new Error(result.error || `JDOK request failed (${response.status}).`)
  }
  return response.blob()
}

export async function downloadProfilePhoto(uid: string, photoFileId: string, user: User) {
  const params = new URLSearchParams({ uid, photoFileId })
  return downloadAvatar(`/profile/photo?${params.toString()}`, user)
}

export async function downloadGroupPhoto(chatId: string, photoFileId: string, user: User) {
  const params = new URLSearchParams({ photoFileId })
  return downloadAvatar(`/chats/${encodeURIComponent(chatId)}/photo?${params.toString()}`, user)
}

export async function sendTextMessage(chat: Chat, user: User, text: string, mentions: string[] = []) {
  const { db } = requireFirebase()
  const messageCollection = collection(db, 'chats', chat.id, 'messages')
  const messageRef = doc(messageCollection)
  const batch = writeBatch(db)

  batch.set(messageRef, {
    senderId: user.uid,
    senderName: user.displayName || user.email || 'JDOK user',
    type: 'text',
    text,
    ...(mentions.length ? { mentions: [...new Set(mentions)] } : {}),
    createdAt: serverTimestamp(),
  })
  batch.update(doc(db, 'chats', chat.id), {
    lastMessagePreview: text.slice(0, 120),
    lastMessageAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  })
  await batch.commit()
}

export async function editTextMessage(chat: Chat, message: ChatMessage, user: User, text: string) {
  const updatedText = text.trim()
  if (message.senderId !== user.uid || message.type !== 'text') {
    throw new Error('You can only edit your own text messages.')
  }
  if (!updatedText || updatedText.length > 4000) {
    throw new Error('Messages must contain 1 to 4,000 characters.')
  }

  const { db } = requireFirebase()
  const messageRef = doc(db, 'chats', chat.id, 'messages', message.id)
  const batch = writeBatch(db)
  batch.update(messageRef, {
    text: updatedText,
    editedAt: serverTimestamp(),
  })

  const latestMessages = await getDocs(query(
    collection(db, 'chats', chat.id, 'messages'),
    orderBy('createdAt', 'desc'),
    limit(1),
  ))
  if (latestMessages.docs[0]?.id === message.id) {
    batch.update(doc(db, 'chats', chat.id), {
      lastMessagePreview: updatedText.slice(0, 120),
      lastMessageAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  }
  await batch.commit()
}

export async function deleteMessage(chat: Chat, message: ChatMessage, user: User) {
  const { db } = requireFirebase()
  const messageRef = doc(db, 'chats', chat.id, 'messages', message.id)
  const latestMessages = await getDocs(query(
    collection(db, 'chats', chat.id, 'messages'),
    orderBy('createdAt', 'desc'),
    limit(2),
  ))
  const latestRemaining = latestMessages.docs
    .filter((messageDoc) => messageDoc.id !== message.id)
    .map((messageDoc) => messageDoc.data())[0]
  const batch = writeBatch(db)
  batch.delete(messageRef)
  batch.update(doc(db, 'chats', chat.id), {
    lastMessagePreview: latestRemaining?.type === 'file'
      ? `Shared a file: ${latestRemaining.fileName || 'attachment'}`.slice(0, 120)
      : typeof latestRemaining?.text === 'string' ? latestRemaining.text.slice(0, 120) : '',
    lastMessageAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  })
  await batch.commit()

  if (message.fileId) {
    await removeFile(chat.id, message.fileId, user)
  }
}

export async function sendFileMessage(chat: Chat, user: User, file: ChatFile) {
  const { db } = requireFirebase()
  const messageCollection = collection(db, 'chats', chat.id, 'messages')
  const messageRef = doc(messageCollection)
  const batch = writeBatch(db)

  batch.set(messageRef, {
    senderId: user.uid,
    senderName: user.displayName || user.email || 'JDOK user',
    type: 'file',
    fileId: file.id,
    fileName: file.name,
    mimeType: file.mimeType,
    size: file.size,
    createdAt: serverTimestamp(),
  })
  batch.update(doc(db, 'chats', chat.id), {
    lastMessagePreview: `Shared a file: ${file.name}`.slice(0, 120),
    lastMessageAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  })
  await batch.commit()
}

async function getIdToken(user: User) {
  return user.getIdToken()
}

export async function uploadFile(chatId: string, user: User, file: File): Promise<ChatFile> {
  if (!apiBaseUrl) throw new Error('VITE_API_BASE_URL is missing from configuration.')

  const token = await getIdToken(user)
  const response = await fetch(`${apiBaseUrl}/media/upload?chatId=${encodeURIComponent(chatId)}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': mimeTypeForUpload(file) || 'application/octet-stream',
      'X-File-Name': encodeURIComponent(file.name),
    },
    body: file,
  })
  const result = await response.json() as ChatFile & { error?: string }
  if (!response.ok) throw new Error(result.error || `Upload failed (${response.status}).`)
  return result
}

export function mimeTypeFromFilename(filename: string) {
  const extension = filename.split('.').pop()?.toLowerCase()
  const mimeTypes: Record<string, string> = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
    gif: 'image/gif',
    mp4: 'video/mp4',
    webm: 'video/webm',
    pdf: 'application/pdf',
    txt: 'text/plain',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  }
  return extension ? mimeTypes[extension] : undefined
}

export function mimeTypeForUpload(file: Pick<File, 'type' | 'name'>) {
  const declaredType = file.type.trim().toLowerCase()
  if (declaredType && declaredType !== 'application/octet-stream') return declaredType
  return mimeTypeFromFilename(file.name) || declaredType
}

export async function downloadFile(chatId: string, fileId: string, user: User): Promise<Blob> {
  if (!apiBaseUrl) throw new Error('VITE_API_BASE_URL is missing from configuration.')

  const token = await getIdToken(user)
  const response = await fetch(
    `${apiBaseUrl}/media/download?chatId=${encodeURIComponent(chatId)}&fileId=${encodeURIComponent(fileId)}`,
    { headers: { Authorization: `Bearer ${token}` } },
  )
  if (!response.ok) {
    const result = await response.json() as { error?: string }
    throw new Error(result.error || `Download failed (${response.status}).`)
  }
  return response.blob()
}

export async function removeFile(chatId: string, fileId: string, user: User) {
  if (!apiBaseUrl) throw new Error('VITE_API_BASE_URL is missing from configuration.')

  const token = await getIdToken(user)
  const response = await fetch(
    `${apiBaseUrl}/media/delete?chatId=${encodeURIComponent(chatId)}&fileId=${encodeURIComponent(fileId)}`,
    { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } },
  )
  if (!response.ok) {
    const result = await response.json() as { error?: string }
    throw new Error(result.error || `Delete failed (${response.status}).`)
  }
}

