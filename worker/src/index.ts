interface Env {
  FIREBASE_PROJECT_ID: string
  FIREBASE_API_KEY: string
  FIREBASE_SERVICE_ACCOUNT_JSON: string
  DRIVE_FOLDER_ID: string
  DRIVE_OAUTH_CLIENT_ID: string
  DRIVE_OAUTH_CLIENT_SECRET: string
  DRIVE_OAUTH_REFRESH_TOKEN: string
  ALLOWED_ORIGINS: string
}

interface ServiceAccount {
  client_email: string
  private_key: string
  project_id?: string
}

interface FirestoreDocument {
  updateTime?: string
  fields?: Record<string, FirestoreValue>
}

interface FirestoreValue {
  stringValue?: string
  integerValue?: string
  booleanValue?: boolean
  arrayValue?: { values?: FirestoreValue[] }
}

interface DriveFile {
  id?: string
  name?: string
  mimeType?: string
  size?: string
}

interface FileMetadata {
  name: string
  mimeType: string
  size: number
  uploadedBy: string
}

class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

const MAX_UPLOAD_BYTES = 20 * 1024 * 1024
const MAX_AVATAR_BYTES = 3 * 1024 * 1024
const MAX_CHAT_MEMBERS = 30
const ALLOWED_AVATAR_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])
const ALLOWED_MIME_TYPES = new Set([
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

let firebaseAccessToken: { value: string; expiresAt: number } | undefined
let driveAccessToken: { value: string; expiresAt: number } | undefined

function jsonResponse(
  body: unknown,
  status: number,
  corsHeaders: Headers,
) {
  const headers = new Headers(corsHeaders)
  headers.set('Content-Type', 'application/json; charset=utf-8')
  headers.set('Cache-Control', 'no-store')
  return new Response(JSON.stringify(body), { status, headers })
}

function getCorsHeaders(request: Request, env: Env) {
  const origin = request.headers.get('Origin')
  const allowedOrigins = env.ALLOWED_ORIGINS.split(',').map((value) => value.trim()).filter(Boolean)
  if (origin && !allowedOrigins.includes(origin)) {
    throw new ApiError(403, 'This website is not allowed to use the JDOK API.')
  }

  const headers = new Headers({
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-File-Name',
    'Access-Control-Max-Age': '3600',
    'Vary': 'Origin',
  })
  if (origin) headers.set('Access-Control-Allow-Origin', origin)
  return headers
}

function getBearerToken(request: Request) {
  const authorization = request.headers.get('Authorization')
  if (!authorization?.startsWith('Bearer ')) {
    throw new ApiError(401, 'Sign in to use JDOK.')
  }
  return authorization.slice('Bearer '.length)
}

async function authenticate(request: Request, env: Env) {
  const idToken = getBearerToken(request)
  const response = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(env.FIREBASE_API_KEY)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken }),
    },
  )
  if (!response.ok) throw new ApiError(401, 'Your sign-in has expired. Sign in again.')
  const result = await response.json() as { users?: { localId?: string }[] }
  const uid = result.users?.[0]?.localId
  if (!uid) throw new ApiError(401, 'Your sign-in could not be verified.')
  return { uid, idToken }
}

function base64Url(value: string | ArrayBuffer) {
  const bytes = typeof value === 'string'
    ? new TextEncoder().encode(value)
    : new Uint8Array(value)
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_')
}

function decodePrivateKey(pem: string) {
  const encoded = pem.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g, '')
  const binary = atob(encoded)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  return bytes.buffer
}

async function getFirebaseAccessToken(env: Env) {
  if (firebaseAccessToken && firebaseAccessToken.expiresAt > Date.now() + 60_000) {
    return firebaseAccessToken.value
  }

  let account: ServiceAccount
  try {
    account = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON) as ServiceAccount
  } catch {
    throw new ApiError(500, 'The Firebase server credential is not configured correctly.')
  }
  if (!account.client_email || !account.private_key) {
    throw new ApiError(500, 'The Firebase server credential is incomplete.')
  }
  if (account.project_id && account.project_id !== env.FIREBASE_PROJECT_ID) {
    throw new ApiError(500, 'The Firebase server credential belongs to a different project.')
  }

  const issuedAt = Math.floor(Date.now() / 1000)
  const unsignedToken = [
    base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' })),
    base64Url(JSON.stringify({
      iss: account.client_email,
      scope: 'https://www.googleapis.com/auth/datastore',
      aud: 'https://oauth2.googleapis.com/token',
      iat: issuedAt,
      exp: issuedAt + 3600,
    })),
  ].join('.')
  const signingKey = await crypto.subtle.importKey(
    'pkcs8',
    decodePrivateKey(account.private_key),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    signingKey,
    new TextEncoder().encode(unsignedToken),
  )
  const assertion = `${unsignedToken}.${base64Url(signature)}`
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  })
  if (!response.ok) {
    console.error('Firebase service-account token exchange failed', response.status)
    throw new ApiError(502, 'JDOK could not access its Firebase project.')
  }

  const tokenResult = await response.json() as { access_token?: string; expires_in?: number }
  if (!tokenResult.access_token) throw new ApiError(502, 'Firebase did not issue an access token.')
  firebaseAccessToken = {
    value: tokenResult.access_token,
    expiresAt: Date.now() + (tokenResult.expires_in ?? 3600) * 1000,
  }
  return firebaseAccessToken.value
}

function firestoreRoot(projectId: string) {
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)`
}

async function firestoreRequest(
  env: Env,
  path: string,
  init: RequestInit = {},
) {
  const token = await getFirebaseAccessToken(env)
  return fetch(`${firestoreRoot(env.FIREBASE_PROJECT_ID)}/${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...init.headers,
    },
  })
}

async function firestoreJson<T>(response: Response, description: string): Promise<T> {
  if (!response.ok) {
    console.error(`${description} failed`, response.status)
    if (response.status === 404) throw new ApiError(404, 'The requested JDOK record was not found.')
    throw new ApiError(502, 'JDOK could not access its chat data.')
  }
  return response.json() as Promise<T>
}

function fieldString(document: FirestoreDocument, name: string) {
  return document.fields?.[name]?.stringValue ?? ''
}

function fieldStrings(document: FirestoreDocument, name: string) {
  return document.fields?.[name]?.arrayValue?.values?.map((value) => value.stringValue ?? '') ?? []
}

function fieldBoolean(document: FirestoreDocument, name: string) {
  return document.fields?.[name]?.booleanValue ?? false
}

function stringArrayField(values: string[]) {
  return { arrayValue: { values: values.map((value) => ({ stringValue: value })) } }
}

async function updateChatFields(
  chatId: string,
  chat: FirestoreDocument,
  env: Env,
  values: Record<string, unknown>,
) {
  const query = new URLSearchParams()
  for (const field of Object.keys(values)) query.append('updateMask.fieldPaths', field)
  if (chat.updateTime) query.set('currentDocument.updateTime', chat.updateTime)
  const response = await firestoreRequest(
    env,
    `documents/chats/${encodeURIComponent(chatId)}?${query.toString()}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ fields: values }),
    },
  )
  if (response.status === 409 || response.status === 400) {
    console.error('Chat update conflicted with another change', response.status)
    throw new ApiError(409, 'This group changed at the same time. Refresh and try again.')
  }
  await firestoreJson<FirestoreDocument>(response, 'Chat update')
}

async function updateUserFields(
  uid: string,
  userDocument: FirestoreDocument,
  env: Env,
  values: Record<string, unknown>,
) {
  const query = new URLSearchParams()
  for (const field of Object.keys(values)) query.append('updateMask.fieldPaths', field)
  if (userDocument.updateTime) query.set('currentDocument.updateTime', userDocument.updateTime)
  const response = await firestoreRequest(
    env,
    `documents/users/${encodeURIComponent(uid)}?${query.toString()}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ fields: values }),
    },
  )
  if (response.status === 409 || response.status === 400) {
    console.error('Profile update conflicted with another change', response.status)
    throw new ApiError(409, 'Your profile changed at the same time. Refresh and try again.')
  }
  await firestoreJson<FirestoreDocument>(response, 'Profile update')
}

async function readChatDocument(chatId: string, env: Env) {
  if (!chatId || chatId.length > 128) throw new ApiError(400, 'A valid chat ID is required.')
  const response = await firestoreRequest(env, `documents/chats/${encodeURIComponent(chatId)}`)
  return firestoreJson<FirestoreDocument>(response, 'Chat lookup')
}

async function readUserDocument(uid: string, env: Env) {
  if (!uid || uid.length > 128) throw new ApiError(400, 'A valid user ID is required.')
  const response = await firestoreRequest(env, `documents/users/${encodeURIComponent(uid)}`)
  return firestoreJson<FirestoreDocument>(response, 'Profile lookup')
}

async function requireChatMember(chatId: string, uid: string, env: Env) {
  const chat = await readChatDocument(chatId, env)
  if (!fieldStrings(chat, 'memberUids').includes(uid)) {
    throw new ApiError(403, 'You are not a member of this conversation.')
  }
  return { createdBy: fieldString(chat, 'createdBy'), document: chat }
}

async function requireGroupManager(chatId: string, uid: string, env: Env) {
  const membership = await requireChatMember(chatId, uid, env)
  const members = fieldStrings(membership.document, 'memberUids')
  if (!fieldBoolean(membership.document, 'isGroup') && members.length <= 2) {
    throw new ApiError(400, 'Group settings are only available in group conversations.')
  }
  const admins = fieldStrings(membership.document, 'adminUids')
  if (membership.createdBy !== uid && !admins.includes(uid)) {
    throw new ApiError(403, 'Only the group creator or an admin can change group settings.')
  }
  return { ...membership, members, admins }
}

async function readLimitedBody(request: Request, maxBytes: number) {
  const declaredLength = Number(request.headers.get('Content-Length') ?? 0)
  if (declaredLength > maxBytes) throw new ApiError(413, 'The request is too large.')
  if (!request.body) throw new ApiError(400, 'The request body is empty.')

  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > maxBytes) {
      await reader.cancel()
      throw new ApiError(413, 'The request is too large.')
    }
    chunks.push(value)
  }

  const body = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    body.set(chunk, offset)
    offset += chunk.byteLength
  }
  return body
}

async function createChat(request: Request, env: Env, uid: string) {
  const bodyBytes = await readLimitedBody(request, 32 * 1024)
  let parsedBody: unknown
  try {
    parsedBody = JSON.parse(new TextDecoder().decode(bodyBytes))
  } catch {
    throw new ApiError(400, 'The chat request is not valid JSON.')
  }
  if (!parsedBody || typeof parsedBody !== 'object' || Array.isArray(parsedBody)) {
    throw new ApiError(400, 'The chat request must be a JSON object.')
  }
  const body = parsedBody as { title?: unknown; memberEmails?: unknown }

  if (!Array.isArray(body.memberEmails)
    || body.memberEmails.some((email) => typeof email !== 'string' || email.length > 254)) {
    throw new ApiError(400, 'Invite members as a list of email addresses.')
  }

  const emails = [...new Set((body.memberEmails as string[]).map((email) => email.trim().toLowerCase()).filter(Boolean))]
  if (!emails.length) throw new ApiError(400, 'Invite at least one existing JDOK account.')
  if (emails.length > MAX_CHAT_MEMBERS - 1) throw new ApiError(400, `A chat can have up to ${MAX_CHAT_MEMBERS} members.`)
  const requestedTitle = typeof body.title === 'string' ? body.title.trim() : ''
  if (emails.length > 1 && (!requestedTitle || requestedTitle.length > 70)) {
    throw new ApiError(400, 'Group name must be between 1 and 70 characters.')
  }

  const queryResponse = await firestoreRequest(env, 'documents:runQuery', {
    method: 'POST',
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: 'users' }],
        where: {
          fieldFilter: {
            field: { fieldPath: 'email' },
            op: 'IN',
            value: { arrayValue: { values: emails.map((email) => ({ stringValue: email })) } },
          },
        },
        limit: MAX_CHAT_MEMBERS - 1,
      },
    }),
  })
  const queryResults = await firestoreJson<{ document?: FirestoreDocument }[]>(queryResponse, 'Invite lookup')
  const invitedUids = queryResults
    .map((result) => result.document?.fields?.uid?.stringValue)
    .filter((value): value is string => Boolean(value))
  const invitedEmails = queryResults
    .map((result) => result.document?.fields?.email?.stringValue)
    .filter((value): value is string => Boolean(value))
  const invitedDisplayNames = queryResults
    .map((result) => result.document?.fields?.displayName?.stringValue)
  const missingEmail = emails.find((email) => !invitedEmails.includes(email))
  if (missingEmail) throw new ApiError(404, `No JDOK account was found for ${missingEmail}.`)
  if (invitedUids.includes(uid)) throw new ApiError(400, 'You cannot invite your own account.')
  const title = emails.length > 1
    ? requestedTitle
    : invitedDisplayNames[0]?.trim() || invitedEmails[0]?.split('@')[0] || 'JDOK member'

  const chatId = crypto.randomUUID().replace(/-/g, '')
  const now = new Date().toISOString()
  const response = await firestoreRequest(
    env,
    `documents/chats?documentId=${encodeURIComponent(chatId)}`,
    {
      method: 'POST',
      body: JSON.stringify({
        fields: {
          title: { stringValue: title },
          description: { stringValue: '' },
          createdBy: { stringValue: uid },
          memberUids: { arrayValue: { values: [uid, ...invitedUids].map((memberUid) => ({ stringValue: memberUid })) } },
          adminUids: stringArrayField([]),
          groupPhotoFileId: { stringValue: '' },
          groupPhotoMimeType: { stringValue: '' },
          isGroup: { booleanValue: emails.length > 1 },
          createdAt: { timestampValue: now },
          updatedAt: { timestampValue: now },
          lastMessageAt: { timestampValue: now },
          lastMessagePreview: { stringValue: '' },
        },
      }),
    },
  )
  await firestoreJson<FirestoreDocument>(response, 'Chat creation')
  return jsonResponse({ chatId, title, memberUids: [uid, ...invitedUids] }, 201, getCorsHeaders(request, env))
}

async function readJsonBody<T>(request: Request): Promise<T> {
  const bodyBytes = await readLimitedBody(request, 32 * 1024)
  let body: unknown
  try {
    body = JSON.parse(new TextDecoder().decode(bodyBytes))
  } catch {
    throw new ApiError(400, 'The request is not valid JSON.')
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new ApiError(400, 'The request body must be a JSON object.')
  }
  return body as T
}

async function updateGroupDetails(request: Request, env: Env, uid: string, chatId: string, corsHeaders: Headers) {
  const { document } = await requireGroupManager(chatId, uid, env)
  const body = await readJsonBody<{ title?: unknown; description?: unknown }>(request)
  const fields: Record<string, unknown> = {
    updatedAt: { timestampValue: new Date().toISOString() },
  }
  if ('title' in body) {
    const title = typeof body.title === 'string' ? body.title.trim() : ''
    if (!title || title.length > 70) throw new ApiError(400, 'Group name must be between 1 and 70 characters.')
    fields.title = { stringValue: title }
  }
  if ('description' in body) {
    const description = typeof body.description === 'string' ? body.description.trim() : ''
    if (description.length > 500) throw new ApiError(400, 'Group details must be 500 characters or fewer.')
    fields.description = { stringValue: description }
  }
  if (!('title' in body) && !('description' in body)) {
    throw new ApiError(400, 'Provide a group name or group details to update.')
  }
  await updateChatFields(chatId, document, env, fields)
  return jsonResponse({ success: true }, 200, corsHeaders)
}

async function addChatMembers(request: Request, env: Env, uid: string, chatId: string, corsHeaders: Headers) {
  const { document } = await requireGroupManager(chatId, uid, env)
  const body = await readJsonBody<{ memberEmails?: unknown }>(request)
  if (!Array.isArray(body.memberEmails)
    || body.memberEmails.some((email) => typeof email !== 'string' || email.length > 254)) {
    throw new ApiError(400, 'Invite members as a list of email addresses.')
  }

  const emails = [...new Set((body.memberEmails as string[]).map((email) => email.trim().toLowerCase()).filter(Boolean))]
  if (!emails.length) throw new ApiError(400, 'Select at least one member to add.')
  const currentMembers = fieldStrings(document, 'memberUids')
  if (currentMembers.length + emails.length > MAX_CHAT_MEMBERS) {
    throw new ApiError(400, `A conversation can have up to ${MAX_CHAT_MEMBERS} members.`)
  }

  const queryResponse = await firestoreRequest(env, 'documents:runQuery', {
    method: 'POST',
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: 'users' }],
        where: {
          fieldFilter: {
            field: { fieldPath: 'email' },
            op: 'IN',
            value: { arrayValue: { values: emails.map((email) => ({ stringValue: email })) } },
          },
        },
        limit: MAX_CHAT_MEMBERS,
      },
    }),
  })
  const queryResults = await firestoreJson<{ document?: FirestoreDocument }[]>(queryResponse, 'Invite lookup')
  const invitedUids = queryResults
    .map((result) => result.document?.fields?.uid?.stringValue)
    .filter((memberUid): memberUid is string => Boolean(memberUid))
  const invitedEmails = queryResults
    .map((result) => result.document?.fields?.email?.stringValue)
    .filter((email): email is string => Boolean(email))
  const missingEmail = emails.find((email) => !invitedEmails.includes(email))
  if (missingEmail) throw new ApiError(404, `No JDOK account was found for ${missingEmail}.`)
  if (invitedUids.some((memberUid) => currentMembers.includes(memberUid))) {
    throw new ApiError(400, 'One or more selected people are already in this group.')
  }

  const members = [...currentMembers, ...invitedUids]
  await updateChatFields(chatId, document, env, {
    memberUids: stringArrayField(members),
    isGroup: { booleanValue: true },
    updatedAt: { timestampValue: new Date().toISOString() },
  })
  return jsonResponse({ memberUids: members }, 200, corsHeaders)
}

async function removeChatMember(
  env: Env,
  actorUid: string,
  chatId: string,
  memberUid: string,
  corsHeaders: Headers,
) {
  const { createdBy, document } = await requireChatMember(chatId, actorUid, env)
  const members = fieldStrings(document, 'memberUids')
  const admins = fieldStrings(document, 'adminUids')
  const isGroup = fieldBoolean(document, 'isGroup') || members.length > 2
  if (!members.includes(memberUid)) throw new ApiError(404, 'That member is no longer in this conversation.')
  if (actorUid !== memberUid) {
    if (!isGroup || (actorUid !== createdBy && !admins.includes(actorUid))) {
      throw new ApiError(403, 'Only a group admin can remove other members.')
    }
    if (memberUid === createdBy) throw new ApiError(403, 'The group creator cannot be removed.')
    if (admins.includes(memberUid) && actorUid !== createdBy) {
      throw new ApiError(403, 'Only the group creator can remove another admin.')
    }
  }
  const remainingMembers = members.filter((uid) => uid !== memberUid)
  const remainingAdmins = admins.filter((uid) => uid !== memberUid)
  const nextCreator = memberUid === createdBy
    ? remainingAdmins.find((uid) => remainingMembers.includes(uid)) ?? remainingMembers[0] ?? createdBy
    : createdBy
  await updateChatFields(chatId, document, env, {
    memberUids: stringArrayField(remainingMembers),
    adminUids: stringArrayField(remainingAdmins.filter((uid) => uid !== nextCreator)),
    createdBy: { stringValue: nextCreator },
    updatedAt: { timestampValue: new Date().toISOString() },
  })
  return jsonResponse({ memberUids: remainingMembers }, 200, corsHeaders)
}

async function setGroupAdmin(
  request: Request,
  env: Env,
  actorUid: string,
  chatId: string,
  memberUid: string,
  corsHeaders: Headers,
) {
  const { createdBy, document, members, admins } = await requireGroupManager(chatId, actorUid, env)
  if (createdBy !== actorUid) throw new ApiError(403, 'Only the group creator can change admin roles.')
  if (!members.includes(memberUid)) throw new ApiError(404, 'That member is no longer in this group.')
  if (memberUid === createdBy) throw new ApiError(400, 'The group creator is already the group owner.')
  const body = await readJsonBody<{ admin?: unknown }>(request)
  if (typeof body.admin !== 'boolean') throw new ApiError(400, 'Choose whether this member should be an admin.')
  const nextAdmins = body.admin
    ? [...new Set([...admins, memberUid])]
    : admins.filter((uid) => uid !== memberUid)
  await updateChatFields(chatId, document, env, {
    adminUids: stringArrayField(nextAdmins),
    updatedAt: { timestampValue: new Date().toISOString() },
  })
  return jsonResponse({ adminUids: nextAdmins }, 200, corsHeaders)
}

async function transferGroupCreator(
  request: Request,
  env: Env,
  actorUid: string,
  chatId: string,
  corsHeaders: Headers,
) {
  const { createdBy, document, members, admins } = await requireGroupManager(chatId, actorUid, env)
  if (createdBy !== actorUid) throw new ApiError(403, 'Only the current group creator can transfer ownership.')
  const body = await readJsonBody<{ memberUid?: unknown }>(request)
  const nextCreator = typeof body.memberUid === 'string' ? body.memberUid : ''
  if (!members.includes(nextCreator) || nextCreator === createdBy) {
    throw new ApiError(400, 'Choose another current group member as the new creator.')
  }
  await updateChatFields(chatId, document, env, {
    createdBy: { stringValue: nextCreator },
    adminUids: stringArrayField([...new Set([...admins, createdBy].filter((uid) => uid !== nextCreator))]),
    updatedAt: { timestampValue: new Date().toISOString() },
  })
  return jsonResponse({ createdBy: nextCreator }, 200, corsHeaders)
}

async function deleteChatForEveryone(env: Env, uid: string, chatId: string, corsHeaders: Headers) {
  const { createdBy, document } = await requireChatMember(chatId, uid, env)
  if (createdBy !== uid) throw new ApiError(403, 'Only the group creator can delete this group for everyone.')
  await updateChatFields(chatId, document, env, {
    memberUids: stringArrayField([]),
    deleted: { booleanValue: true },
    updatedAt: { timestampValue: new Date().toISOString() },
  })
  return jsonResponse({ success: true }, 200, corsHeaders)
}

async function cleanupPreviousImage(oldFileId: string, newFileId: string, env: Env) {
  if (!oldFileId || oldFileId === newFileId) return ''
  try {
    await deleteDriveImage(oldFileId, env)
    return ''
  } catch (error) {
    console.error('Previous profile or group image remains in Drive', error instanceof Error ? error.message : 'Unknown error')
    return 'The new image was saved, but the previous image could not be removed from Drive.'
  }
}

async function cleanupFailedImageUpload(fileId: string, env: Env) {
  try {
    await deleteDriveImage(fileId, env)
  } catch (error) {
    console.error('Unattached profile or group image could not be removed from Drive', error instanceof Error ? error.message : 'Unknown error')
  }
}

async function updateUserProfile(request: Request, env: Env, uid: string, corsHeaders: Headers) {
  const body = await readJsonBody<{ displayName?: unknown; about?: unknown }>(request)
  const displayName = typeof body.displayName === 'string' ? body.displayName.trim() : ''
  const about = typeof body.about === 'string' ? body.about.trim() : ''
  if (!displayName || displayName.length > 100) {
    throw new ApiError(400, 'Your display name must be between 1 and 100 characters.')
  }
  if (about.length > 200) throw new ApiError(400, 'Your profile details must be 200 characters or fewer.')
  const userDocument = await readUserDocument(uid, env)
  await updateUserFields(uid, userDocument, env, {
    displayName: { stringValue: displayName },
    about: { stringValue: about },
    updatedAt: { timestampValue: new Date().toISOString() },
  })
  return jsonResponse({ success: true }, 200, corsHeaders)
}

async function uploadUserPhoto(request: Request, env: Env, uid: string, corsHeaders: Headers) {
  const userDocument = await readUserDocument(uid, env)
  const previousFileId = fieldString(userDocument, 'photoFileId')
  const image = await uploadPrivateImage(request, env, uid, 'profile')
  try {
    await updateUserFields(uid, userDocument, env, {
      photoFileId: { stringValue: image.fileId },
      photoMimeType: { stringValue: image.mimeType },
      updatedAt: { timestampValue: new Date().toISOString() },
    })
  } catch (error) {
    await cleanupFailedImageUpload(image.fileId, env)
    throw error
  }
  const cleanupWarning = await cleanupPreviousImage(previousFileId, image.fileId, env)
  return jsonResponse({ photoFileId: image.fileId, cleanupWarning }, 200, corsHeaders)
}

async function removeUserPhoto(env: Env, uid: string, corsHeaders: Headers) {
  const userDocument = await readUserDocument(uid, env)
  const previousFileId = fieldString(userDocument, 'photoFileId')
  await updateUserFields(uid, userDocument, env, {
    photoFileId: { stringValue: '' },
    photoMimeType: { stringValue: '' },
    updatedAt: { timestampValue: new Date().toISOString() },
  })
  const cleanupWarning = await cleanupPreviousImage(previousFileId, '', env)
  return jsonResponse({ success: true, cleanupWarning }, 200, corsHeaders)
}

async function downloadUserPhoto(
  request: Request,
  env: Env,
  corsHeaders: Headers,
) {
  await authenticate(request, env)
  const url = new URL(request.url)
  const profileUid = url.searchParams.get('uid') ?? ''
  const requestedFileId = url.searchParams.get('photoFileId') ?? ''
  const userDocument = await readUserDocument(profileUid, env)
  const fileId = fieldString(userDocument, 'photoFileId')
  if (!fileId || fileId !== requestedFileId) throw new ApiError(404, 'No profile photo has been set.')
  return serveDriveImage(fileId, fieldString(userDocument, 'photoMimeType'), env, corsHeaders)
}

async function updateGroupPhotoFields(
  env: Env,
  uid: string,
  chatId: string,
  fields: Record<string, unknown>,
) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const { document } = await requireGroupManager(chatId, uid, env)
    const previousFileId = fieldString(document, 'groupPhotoFileId')
    try {
      await updateChatFields(chatId, document, env, {
        ...fields,
        updatedAt: { timestampValue: new Date().toISOString() },
      })
      return previousFileId
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 409 || attempt === 2) throw error
    }
  }
  throw new ApiError(409, 'This group changed at the same time. Refresh and try again.')
}

async function uploadGroupPhoto(request: Request, env: Env, uid: string, chatId: string, corsHeaders: Headers) {
  await requireGroupManager(chatId, uid, env)
  const image = await uploadPrivateImage(request, env, uid, 'group')
  let previousFileId: string
  try {
    previousFileId = await updateGroupPhotoFields(env, uid, chatId, {
      groupPhotoFileId: { stringValue: image.fileId },
      groupPhotoMimeType: { stringValue: image.mimeType },
    })
  } catch (error) {
    await cleanupFailedImageUpload(image.fileId, env)
    throw error
  }
  const cleanupWarning = await cleanupPreviousImage(previousFileId, image.fileId, env)
  return jsonResponse({ photoFileId: image.fileId, cleanupWarning }, 200, corsHeaders)
}

async function removeGroupPhoto(env: Env, uid: string, chatId: string, corsHeaders: Headers) {
  const previousFileId = await updateGroupPhotoFields(env, uid, chatId, {
    groupPhotoFileId: { stringValue: '' },
    groupPhotoMimeType: { stringValue: '' },
  })
  const cleanupWarning = await cleanupPreviousImage(previousFileId, '', env)
  return jsonResponse({ success: true, cleanupWarning }, 200, corsHeaders)
}

async function downloadGroupPhoto(
  request: Request,
  env: Env,
  uid: string,
  chatId: string,
  corsHeaders: Headers,
) {
  const { document } = await requireChatMember(chatId, uid, env)
  const requestedFileId = new URL(request.url).searchParams.get('photoFileId') ?? ''
  const fileId = fieldString(document, 'groupPhotoFileId')
  if (!fileId || fileId !== requestedFileId) throw new ApiError(404, 'No group photo has been set.')
  return serveDriveImage(fileId, fieldString(document, 'groupPhotoMimeType'), env, corsHeaders)
}

function cleanFilename(rawName: string) {
  const normalized = rawName.normalize('NFKC').replace(/[\\/]/g, '_').trim()
  return (normalized || 'upload').slice(0, 160)
}

function uploadMimeType(contentType: string | null, filename: string) {
  const declaredType = contentType?.split(';')[0].trim().toLowerCase() ?? ''
  if (declaredType && declaredType !== 'application/octet-stream') return declaredType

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
  return (extension && mimeTypes[extension]) || declaredType || 'application/octet-stream'
}

function makeMultipartBody(
  source: ReadableStream<Uint8Array>,
  boundary: string,
  metadata: { name: string; parents: string[] },
  mimeType: string,
) {
  const reader = source.getReader()
  const encoder = new TextEncoder()
  const prefix = encoder.encode(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`,
  )
  const suffix = encoder.encode(`\r\n--${boundary}--`)
  const tracker: { size: number; failure?: ApiError } = { size: 0 }
  let state: 'prefix' | 'file' | 'suffix' | 'closed' = 'prefix'

  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (state === 'prefix') {
        state = 'file'
        controller.enqueue(prefix)
        return
      }
      if (state === 'file') {
        try {
          const { done, value } = await reader.read()
          if (done) {
            if (tracker.size === 0) {
              tracker.failure = new ApiError(400, 'The upload is empty.')
              controller.error(tracker.failure)
              return
            }
            state = 'suffix'
            controller.enqueue(suffix)
            return
          }
          tracker.size += value.byteLength
          if (tracker.size > MAX_UPLOAD_BYTES) {
            tracker.failure = new ApiError(413, 'Files must be 20 MB or smaller.')
            await reader.cancel()
            controller.error(tracker.failure)
            return
          }
          controller.enqueue(value)
        } catch (error) {
          controller.error(error)
        }
        return
      }
      if (state === 'suffix') {
        state = 'closed'
        controller.close()
        return
      }
      controller.close()
    },
    async cancel(reason) {
      await reader.cancel(reason)
    },
  })
  return { stream, tracker }
}

async function getDriveAccessToken(env: Env) {
  if (driveAccessToken && driveAccessToken.expiresAt > Date.now() + 60_000) {
    return driveAccessToken.value
  }
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env.DRIVE_OAUTH_CLIENT_ID,
      client_secret: env.DRIVE_OAUTH_CLIENT_SECRET,
      refresh_token: env.DRIVE_OAUTH_REFRESH_TOKEN,
      grant_type: 'refresh_token',
    }),
  })
  if (!response.ok) {
    console.error('Google Drive token refresh failed', response.status)
    throw new ApiError(502, 'JDOK could not connect to its shared Drive.')
  }
  const result = await response.json() as { access_token?: string; expires_in?: number }
  if (!result.access_token) throw new ApiError(502, 'Google Drive did not issue an access token.')
  driveAccessToken = {
    value: result.access_token,
    expiresAt: Date.now() + (result.expires_in ?? 3600) * 1000,
  }
  return driveAccessToken.value
}

async function uploadPrivateImage(request: Request, env: Env, uid: string, category: string) {
  const mimeType = request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() ?? ''
  if (!ALLOWED_AVATAR_TYPES.has(mimeType)) {
    throw new ApiError(400, 'Choose a JPEG, PNG, or WebP image.')
  }
  const bytes = await readLimitedBody(request, MAX_AVATAR_BYTES)
  if (!bytes.byteLength) throw new ApiError(400, 'The image upload is empty.')
  const boundary = `jdok-${crypto.randomUUID()}`
  const source = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes)
      controller.close()
    },
  })
  const { stream } = makeMultipartBody(
    source,
    boundary,
    { name: `jdok-${category}-${uid}-${crypto.randomUUID()}`, parents: [env.DRIVE_FOLDER_ID] },
    mimeType,
  )
  const accessToken = await getDriveAccessToken(env)
  const response = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: stream,
    },
  )
  if (!response.ok) {
    console.error('Google Drive avatar upload failed', response.status)
    throw new ApiError(502, 'The image could not be stored in the shared Drive.')
  }
  const file = await response.json() as DriveFile
  if (!file.id) throw new ApiError(502, 'Google Drive did not return an image ID.')
  return { fileId: file.id, mimeType }
}

async function deleteDriveImage(fileId: string, env: Env) {
  if (!fileId) return
  const accessToken = await getDriveAccessToken(env)
  const response = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  if (!response.ok && response.status !== 404) {
    console.error('Google Drive avatar cleanup failed', response.status)
    throw new ApiError(502, 'The image was updated, but the previous Drive image could not be removed.')
  }
}

async function serveDriveImage(fileId: string, mimeType: string, env: Env, corsHeaders: Headers) {
  if (!fileId) throw new ApiError(404, 'No profile or group photo has been set.')
  const accessToken = await getDriveAccessToken(env)
  const response = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
  )
  if (!response.ok) {
    console.error('Google Drive avatar download failed', response.status)
    throw new ApiError(502, 'The image could not be loaded from the shared Drive.')
  }
  const headers = new Headers(corsHeaders)
  headers.set('Content-Type', ALLOWED_AVATAR_TYPES.has(mimeType) ? mimeType : 'application/octet-stream')
  headers.set('Cache-Control', 'private, no-store')
  headers.set('X-Content-Type-Options', 'nosniff')
  return new Response(response.body, { headers })
}

async function uploadFile(request: Request, env: Env, uid: string, corsHeaders: Headers) {
  const chatId = new URL(request.url).searchParams.get('chatId') ?? ''
  await requireChatMember(chatId, uid, env)

  const encodedName = request.headers.get('X-File-Name')
  if (!encodedName) throw new ApiError(400, 'File name is required.')
  let originalName: string
  try {
    originalName = decodeURIComponent(encodedName)
  } catch {
    throw new ApiError(400, 'File name is invalid.')
  }
  const name = cleanFilename(originalName)
  const mimeType = uploadMimeType(request.headers.get('Content-Type'), name)
  if (!ALLOWED_MIME_TYPES.has(mimeType)) throw new ApiError(400, 'This file type is not supported.')
  const declaredLength = Number(request.headers.get('Content-Length') ?? 0)
  if (declaredLength > MAX_UPLOAD_BYTES) throw new ApiError(413, 'Files must be 20 MB or smaller.')
  if (!request.body) throw new ApiError(400, 'The upload is empty.')

  const boundary = `jdok-${crypto.randomUUID()}`
  const { stream, tracker } = makeMultipartBody(
    request.body,
    boundary,
    { name, parents: [env.DRIVE_FOLDER_ID] },
    mimeType,
  )
  let driveFileId = ''
  try {
    const accessToken = await getDriveAccessToken(env)
    const response = await fetch(
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,size',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': `multipart/related; boundary=${boundary}`,
        },
        body: stream,
      },
    )
    if (!response.ok) {
      console.error('Google Drive upload failed', response.status)
      if (tracker.failure) throw tracker.failure
      throw new ApiError(502, 'The file could not be stored in the shared Drive.')
    }
    const file = await response.json() as DriveFile
    if (!file.id) throw new ApiError(502, 'Google Drive did not return a file ID.')
    driveFileId = file.id

    const fileMetadata: FileMetadata = {
      name,
      mimeType,
      size: tracker.size,
      uploadedBy: uid,
    }
    const metadataResponse = await firestoreRequest(
      env,
      `documents/chats/${encodeURIComponent(chatId)}/files?documentId=${encodeURIComponent(driveFileId)}`,
      {
        method: 'POST',
        body: JSON.stringify({
          fields: {
            fileId: { stringValue: driveFileId },
            name: { stringValue: fileMetadata.name },
            mimeType: { stringValue: fileMetadata.mimeType },
            size: { integerValue: String(fileMetadata.size) },
            uploadedBy: { stringValue: uid },
            createdAt: { timestampValue: new Date().toISOString() },
          },
        }),
      },
    )
    await firestoreJson<FirestoreDocument>(metadataResponse, 'File metadata creation')
    return jsonResponse({
      id: driveFileId,
      name,
      mimeType,
      size: fileMetadata.size,
    }, 201, corsHeaders)
  } catch (error) {
    if (tracker.failure) throw tracker.failure
    if (driveFileId) {
      const accessToken = await getDriveAccessToken(env)
      const cleanup = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveFileId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${accessToken}` },
      })
      if (!cleanup.ok) console.error('Could not clean up an unrecorded Drive upload', cleanup.status)
    }
    throw error
  }
}

async function getFileMetadata(chatId: string, fileId: string, env: Env): Promise<FileMetadata> {
  if (!fileId || fileId.length > 200) throw new ApiError(400, 'A valid file ID is required.')
  const response = await firestoreRequest(
    env,
    `documents/chats/${encodeURIComponent(chatId)}/files/${encodeURIComponent(fileId)}`,
  )
  const document = await firestoreJson<FirestoreDocument>(response, 'File metadata lookup')
  const size = Number(document.fields?.size?.integerValue ?? 0)
  return {
    name: fieldString(document, 'name'),
    mimeType: fieldString(document, 'mimeType'),
    size,
    uploadedBy: fieldString(document, 'uploadedBy'),
  }
}

async function downloadFile(request: Request, env: Env, uid: string, corsHeaders: Headers) {
  const url = new URL(request.url)
  const chatId = url.searchParams.get('chatId') ?? ''
  const fileId = url.searchParams.get('fileId') ?? ''
  await requireChatMember(chatId, uid, env)
  const file = await getFileMetadata(chatId, fileId, env)
  const accessToken = await getDriveAccessToken(env)
  const response = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  if (!response.ok) {
    console.error('Google Drive download failed', response.status)
    throw new ApiError(502, 'The file could not be downloaded from the shared Drive.')
  }
  const headers = new Headers(corsHeaders)
  headers.set('Content-Type', file.mimeType || 'application/octet-stream')
  headers.set('Content-Disposition', `attachment; filename="download"; filename*=UTF-8''${encodeURIComponent(cleanFilename(file.name))}`)
  headers.set('Cache-Control', 'private, no-store')
  headers.set('X-Content-Type-Options', 'nosniff')
  return new Response(response.body, { headers })
}

async function deleteFile(request: Request, env: Env, uid: string, corsHeaders: Headers) {
  const url = new URL(request.url)
  const chatId = url.searchParams.get('chatId') ?? ''
  const fileId = url.searchParams.get('fileId') ?? ''
  const chat = await requireChatMember(chatId, uid, env)
  const file = await getFileMetadata(chatId, fileId, env)
  if (file.uploadedBy !== uid && chat.createdBy !== uid) {
    throw new ApiError(403, 'Only the uploader or conversation creator can delete this file.')
  }

  const accessToken = await getDriveAccessToken(env)
  const driveResponse = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  if (!driveResponse.ok) {
    console.error('Google Drive delete failed', driveResponse.status)
    throw new ApiError(502, 'The file could not be deleted from the shared Drive.')
  }
  const firestoreResponse = await firestoreRequest(
    env,
    `documents/chats/${encodeURIComponent(chatId)}/files/${encodeURIComponent(fileId)}`,
    { method: 'DELETE' },
  )
  if (!firestoreResponse.ok) {
    console.error('File metadata deletion failed', firestoreResponse.status)
    throw new ApiError(502, 'The file was removed from Drive, but its chat record could not be cleared.')
  }
  return new Response(null, { status: 204, headers: corsHeaders })
}

export default {
  async fetch(request: Request, env: Env) {
    let corsHeaders: Headers
    try {
      corsHeaders = getCorsHeaders(request, env)
    } catch (error) {
      if (error instanceof ApiError) return jsonResponse({ error: error.message }, error.status, new Headers())
      throw error
    }

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders })
    try {
      const url = new URL(request.url)
      if (request.method === 'POST' && url.pathname === '/chats') {
        const { uid } = await authenticate(request, env)
        return await createChat(request, env, uid)
      }

      if (request.method === 'PATCH' && url.pathname === '/profile') {
        const { uid } = await authenticate(request, env)
        return await updateUserProfile(request, env, uid, corsHeaders)
      }
      if (url.pathname === '/profile/photo') {
        if (request.method === 'GET') return await downloadUserPhoto(request, env, corsHeaders)
        const { uid } = await authenticate(request, env)
        if (request.method === 'POST') return await uploadUserPhoto(request, env, uid, corsHeaders)
        if (request.method === 'DELETE') return await removeUserPhoto(env, uid, corsHeaders)
      }

      const groupPhotoRoute = url.pathname.match(/^\/chats\/([^/]+)\/photo$/)
      if (groupPhotoRoute) {
        const { uid } = await authenticate(request, env)
        const chatId = decodeURIComponent(groupPhotoRoute[1])
        if (request.method === 'GET') return await downloadGroupPhoto(request, env, uid, chatId, corsHeaders)
        if (request.method === 'POST') return await uploadGroupPhoto(request, env, uid, chatId, corsHeaders)
        if (request.method === 'DELETE') return await removeGroupPhoto(env, uid, chatId, corsHeaders)
      }

      const creatorRoute = url.pathname.match(/^\/chats\/([^/]+)\/creator$/)
      if (creatorRoute && request.method === 'POST') {
        const { uid } = await authenticate(request, env)
        return await transferGroupCreator(request, env, uid, decodeURIComponent(creatorRoute[1]), corsHeaders)
      }

      const chatRoute = url.pathname.match(/^\/chats\/([^/]+)(?:\/members(?:\/([^/]+))?)?$/)
      if (chatRoute) {
        const { uid } = await authenticate(request, env)
        const chatId = decodeURIComponent(chatRoute[1])
        const memberUid = chatRoute[2] ? decodeURIComponent(chatRoute[2]) : ''
        if (request.method === 'PATCH' && !url.pathname.includes('/members')) {
          return await updateGroupDetails(request, env, uid, chatId, corsHeaders)
        }
        if (request.method === 'POST' && url.pathname.endsWith('/members')) {
          return await addChatMembers(request, env, uid, chatId, corsHeaders)
        }
        if (request.method === 'PATCH' && memberUid) {
          return await setGroupAdmin(request, env, uid, chatId, memberUid, corsHeaders)
        }
        if (request.method === 'DELETE' && memberUid) {
          return await removeChatMember(env, uid, chatId, memberUid, corsHeaders)
        }
        if (request.method === 'DELETE' && !url.pathname.includes('/members')) {
          return await deleteChatForEveryone(env, uid, chatId, corsHeaders)
        }
      }

      if (request.method === 'POST' && url.pathname === '/media/upload') {
        const { uid } = await authenticate(request, env)
        return await uploadFile(request, env, uid, corsHeaders)
      }

      if (request.method === 'GET' && url.pathname === '/media/download') {
        const { uid } = await authenticate(request, env)
        return await downloadFile(request, env, uid, corsHeaders)
      }

      if (request.method === 'DELETE' && url.pathname === '/media/delete') {
        const { uid } = await authenticate(request, env)
        return await deleteFile(request, env, uid, corsHeaders)
      }

      return jsonResponse({ error: 'API route not found.' }, 404, corsHeaders)
    } catch (error) {
      if (error instanceof ApiError) {
        return jsonResponse({ error: error.message }, error.status, corsHeaders)
      }
      console.error('JDOK API request failed', error instanceof Error ? error.message : 'Unknown error')
      return jsonResponse({ error: 'The request could not be completed. Please try again.' }, 500, corsHeaders)
    }
  },
}
