import {
  collection,
  doc,
  getDocs,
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
  createdBy: string
  memberUids: string[]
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
  createdAt?: Timestamp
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
}

function chatsFromSnapshot(snapshot: QuerySnapshot<DocumentData>): Chat[] {
  return snapshot.docs.map((chatDoc) => ({
    id: chatDoc.id,
    ...chatDoc.data(),
  })) as Chat[]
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
    }))
    .filter((directoryUser) => directoryUser.uid !== currentUid && directoryUser.email)
    .sort((left, right) => left.displayName.localeCompare(right.displayName))
}

export async function createChat(title: string, memberEmails: string[], user: User) {
  if (!apiBaseUrl) throw new Error('VITE_API_BASE_URL is missing from configuration.')

  const token = await getIdToken(user)
  const response = await fetch(`${apiBaseUrl}/chats`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ title, memberEmails }),
  })
  const result = await response.json() as { chatId?: string; memberUids?: string[]; error?: string }
  if (!response.ok || !result.chatId) {
    throw new Error(result.error || `Chat creation failed (${response.status}).`)
  }
  return { chatId: result.chatId, memberUids: result.memberUids ?? [user.uid] }
}

export async function sendTextMessage(chat: Chat, user: User, text: string) {
  const { db } = requireFirebase()
  const messageCollection = collection(db, 'chats', chat.id, 'messages')
  const messageRef = doc(messageCollection)
  const batch = writeBatch(db)

  batch.set(messageRef, {
    senderId: user.uid,
    senderName: user.displayName || user.email || 'JDOK user',
    type: 'text',
    text,
    createdAt: serverTimestamp(),
  })
  batch.update(doc(db, 'chats', chat.id), {
    lastMessagePreview: text.slice(0, 120),
    lastMessageAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  })
  await batch.commit()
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

