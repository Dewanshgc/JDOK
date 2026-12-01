var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// src/index.ts
var ApiError = class extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
  status;
  static {
    __name(this, "ApiError");
  }
};
var MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
var MAX_AVATAR_BYTES = 3 * 1024 * 1024;
var MAX_CHAT_MEMBERS = 30;
var ALLOWED_AVATAR_TYPES = /* @__PURE__ */ new Set(["image/jpeg", "image/png", "image/webp"]);
var ALLOWED_MIME_TYPES = /* @__PURE__ */ new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "video/mp4",
  "video/webm",
  "application/pdf",
  "text/plain",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
]);
var firebaseAccessToken;
var driveAccessToken;
function jsonResponse(body, status, corsHeaders) {
  const headers = new Headers(corsHeaders);
  headers.set("Content-Type", "application/json; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  return new Response(JSON.stringify(body), { status, headers });
}
__name(jsonResponse, "jsonResponse");
function getCorsHeaders(request, env) {
  const origin = request.headers.get("Origin");
  const allowedOrigins = env.ALLOWED_ORIGINS.split(",").map((value) => value.trim()).filter(Boolean);
  if (origin && !allowedOrigins.includes(origin)) {
    throw new ApiError(403, "This website is not allowed to use the JDOK API.");
  }
  const headers = new Headers({
    "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type, X-File-Name",
    "Access-Control-Max-Age": "3600",
    "Vary": "Origin"
  });
  if (origin) headers.set("Access-Control-Allow-Origin", origin);
  return headers;
}
__name(getCorsHeaders, "getCorsHeaders");
function getBearerToken(request) {
  const authorization = request.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) {
    throw new ApiError(401, "Sign in to use JDOK.");
  }
  return authorization.slice("Bearer ".length);
}
__name(getBearerToken, "getBearerToken");
async function authenticate(request, env) {
  const idToken = getBearerToken(request);
  const response = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(env.FIREBASE_API_KEY)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken })
    }
  );
  if (!response.ok) throw new ApiError(401, "Your sign-in has expired. Sign in again.");
  const result = await response.json();
  const uid = result.users?.[0]?.localId;
  if (!uid) throw new ApiError(401, "Your sign-in could not be verified.");
  return { uid, idToken };
}
__name(authenticate, "authenticate");
function base64Url(value) {
  const bytes = typeof value === "string" ? new TextEncoder().encode(value) : new Uint8Array(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}
__name(base64Url, "base64Url");
function decodePrivateKey(pem) {
  const encoded = pem.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g, "");
  const binary = atob(encoded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes.buffer;
}
__name(decodePrivateKey, "decodePrivateKey");
async function getFirebaseAccessToken(env) {
  if (firebaseAccessToken && firebaseAccessToken.expiresAt > Date.now() + 6e4) {
    return firebaseAccessToken.value;
  }
  let account;
  try {
    account = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON);
  } catch {
    throw new ApiError(500, "The Firebase server credential is not configured correctly.");
  }
  if (!account.client_email || !account.private_key) {
    throw new ApiError(500, "The Firebase server credential is incomplete.");
  }
  if (account.project_id && account.project_id !== env.FIREBASE_PROJECT_ID) {
    throw new ApiError(500, "The Firebase server credential belongs to a different project.");
  }
  const issuedAt = Math.floor(Date.now() / 1e3);
  const unsignedToken = [
    base64Url(JSON.stringify({ alg: "RS256", typ: "JWT" })),
    base64Url(JSON.stringify({
      iss: account.client_email,
      scope: "https://www.googleapis.com/auth/datastore",
      aud: "https://oauth2.googleapis.com/token",
      iat: issuedAt,
      exp: issuedAt + 3600
    }))
  ].join(".");
  const signingKey = await crypto.subtle.importKey(
    "pkcs8",
    decodePrivateKey(account.private_key),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    signingKey,
    new TextEncoder().encode(unsignedToken)
  );
  const assertion = `${unsignedToken}.${base64Url(signature)}`;
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion
    })
  });
  if (!response.ok) {
    console.error("Firebase service-account token exchange failed", response.status);
    throw new ApiError(502, "JDOK could not access its Firebase project.");
  }
  const tokenResult = await response.json();
  if (!tokenResult.access_token) throw new ApiError(502, "Firebase did not issue an access token.");
  firebaseAccessToken = {
    value: tokenResult.access_token,
    expiresAt: Date.now() + (tokenResult.expires_in ?? 3600) * 1e3
  };
  return firebaseAccessToken.value;
}
__name(getFirebaseAccessToken, "getFirebaseAccessToken");
function firestoreRoot(projectId) {
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)`;
}
__name(firestoreRoot, "firestoreRoot");
async function firestoreRequest(env, path, init = {}) {
  const token = await getFirebaseAccessToken(env);
  return fetch(`${firestoreRoot(env.FIREBASE_PROJECT_ID)}/${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...init.headers
    }
  });
}
__name(firestoreRequest, "firestoreRequest");
async function firestoreJson(response, description) {
  if (!response.ok) {
    console.error(`${description} failed`, response.status);
    if (response.status === 404) throw new ApiError(404, "The requested JDOK record was not found.");
    throw new ApiError(502, "JDOK could not access its chat data.");
  }
  return response.json();
}
__name(firestoreJson, "firestoreJson");
function fieldString(document, name) {
  return document.fields?.[name]?.stringValue ?? "";
}
__name(fieldString, "fieldString");
function fieldStrings(document, name) {
  return document.fields?.[name]?.arrayValue?.values?.map((value) => value.stringValue ?? "") ?? [];
}
__name(fieldStrings, "fieldStrings");
function fieldBoolean(document, name) {
  return document.fields?.[name]?.booleanValue ?? false;
}
__name(fieldBoolean, "fieldBoolean");
function stringArrayField(values) {
  return { arrayValue: { values: values.map((value) => ({ stringValue: value })) } };
}
__name(stringArrayField, "stringArrayField");
async function updateChatFields(chatId, chat, env, values) {
  const query = new URLSearchParams();
  for (const field of Object.keys(values)) query.append("updateMask.fieldPaths", field);
  if (chat.updateTime) query.set("currentDocument.updateTime", chat.updateTime);
  const response = await firestoreRequest(
    env,
    `documents/chats/${encodeURIComponent(chatId)}?${query.toString()}`,
    {
      method: "PATCH",
      body: JSON.stringify({ fields: values })
    }
  );
  if (response.status === 409 || response.status === 400) {
    console.error("Chat update conflicted with another change", response.status);
    throw new ApiError(409, "This group changed at the same time. Refresh and try again.");
  }
  await firestoreJson(response, "Chat update");
}
__name(updateChatFields, "updateChatFields");
async function updateUserFields(uid, userDocument, env, values) {
  const query = new URLSearchParams();
  for (const field of Object.keys(values)) query.append("updateMask.fieldPaths", field);
  if (userDocument.updateTime) query.set("currentDocument.updateTime", userDocument.updateTime);
  const response = await firestoreRequest(
    env,
    `documents/users/${encodeURIComponent(uid)}?${query.toString()}`,
    {
      method: "PATCH",
      body: JSON.stringify({ fields: values })
    }
  );
  if (response.status === 409 || response.status === 400) {
    console.error("Profile update conflicted with another change", response.status);
    throw new ApiError(409, "Your profile changed at the same time. Refresh and try again.");
  }
  await firestoreJson(response, "Profile update");
}
__name(updateUserFields, "updateUserFields");
async function readChatDocument(chatId, env) {
  if (!chatId || chatId.length > 128) throw new ApiError(400, "A valid chat ID is required.");
  const response = await firestoreRequest(env, `documents/chats/${encodeURIComponent(chatId)}`);
  return firestoreJson(response, "Chat lookup");
}
__name(readChatDocument, "readChatDocument");
async function readUserDocument(uid, env) {
  if (!uid || uid.length > 128) throw new ApiError(400, "A valid user ID is required.");
  const response = await firestoreRequest(env, `documents/users/${encodeURIComponent(uid)}`);
  return firestoreJson(response, "Profile lookup");
}
__name(readUserDocument, "readUserDocument");
async function requireChatMember(chatId, uid, env) {
  const chat = await readChatDocument(chatId, env);
  if (!fieldStrings(chat, "memberUids").includes(uid)) {
    throw new ApiError(403, "You are not a member of this conversation.");
  }
  return { createdBy: fieldString(chat, "createdBy"), document: chat };
}
__name(requireChatMember, "requireChatMember");
async function requireGroupManager(chatId, uid, env) {
  const membership = await requireChatMember(chatId, uid, env);
  const members = fieldStrings(membership.document, "memberUids");
  if (!fieldBoolean(membership.document, "isGroup") && members.length <= 2) {
    throw new ApiError(400, "Group settings are only available in group conversations.");
  }
  const admins = fieldStrings(membership.document, "adminUids");
  if (membership.createdBy !== uid && !admins.includes(uid)) {
    throw new ApiError(403, "Only the group creator or an admin can change group settings.");
  }
  return { ...membership, members, admins };
}
__name(requireGroupManager, "requireGroupManager");
async function readLimitedBody(request, maxBytes) {
  const declaredLength = Number(request.headers.get("Content-Length") ?? 0);
  if (declaredLength > maxBytes) throw new ApiError(413, "The request is too large.");
  if (!request.body) throw new ApiError(400, "The request body is empty.");
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw new ApiError(413, "The request is too large.");
    }
    chunks.push(value);
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}
__name(readLimitedBody, "readLimitedBody");
async function createChat(request, env, uid) {
  const bodyBytes = await readLimitedBody(request, 32 * 1024);
  let body;
  try {
    body = JSON.parse(new TextDecoder().decode(bodyBytes));
  } catch {
    throw new ApiError(400, "The chat request is not valid JSON.");
  }
  const title = typeof body.title === "string" ? body.title.trim() : "";
  if (!title || title.length > 70) throw new ApiError(400, "Chat name must be between 1 and 70 characters.");
  if (!Array.isArray(body.memberEmails) || body.memberEmails.some((email) => typeof email !== "string" || email.length > 254)) {
    throw new ApiError(400, "Invite members as a list of email addresses.");
  }
  const emails = [...new Set(body.memberEmails.map((email) => email.trim().toLowerCase()).filter(Boolean))];
  if (!emails.length) throw new ApiError(400, "Invite at least one existing JDOK account.");
  if (emails.length > MAX_CHAT_MEMBERS - 1) throw new ApiError(400, `A chat can have up to ${MAX_CHAT_MEMBERS} members.`);
  const queryResponse = await firestoreRequest(env, "documents:runQuery", {
    method: "POST",
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: "users" }],
        where: {
          fieldFilter: {
            field: { fieldPath: "email" },
            op: "IN",
            value: { arrayValue: { values: emails.map((email) => ({ stringValue: email })) } }
          }
        },
        limit: MAX_CHAT_MEMBERS - 1
      }
    })
  });
  const queryResults = await firestoreJson(queryResponse, "Invite lookup");
  const invitedUids = queryResults.map((result) => result.document?.fields?.uid?.stringValue).filter((value) => Boolean(value));
  const invitedEmails = queryResults.map((result) => result.document?.fields?.email?.stringValue).filter((value) => Boolean(value));
  const missingEmail = emails.find((email) => !invitedEmails.includes(email));
  if (missingEmail) throw new ApiError(404, `No JDOK account was found for ${missingEmail}.`);
  if (invitedUids.includes(uid)) throw new ApiError(400, "You cannot invite your own account.");
  const chatId = crypto.randomUUID().replace(/-/g, "");
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const response = await firestoreRequest(
    env,
    `documents/chats?documentId=${encodeURIComponent(chatId)}`,
    {
      method: "POST",
      body: JSON.stringify({
        fields: {
          title: { stringValue: title },
          description: { stringValue: "" },
          createdBy: { stringValue: uid },
          memberUids: { arrayValue: { values: [uid, ...invitedUids].map((memberUid) => ({ stringValue: memberUid })) } },
          adminUids: stringArrayField([]),
          groupPhotoFileId: { stringValue: "" },
          groupPhotoMimeType: { stringValue: "" },
          isGroup: { booleanValue: invitedUids.length > 1 },
          createdAt: { timestampValue: now },
          updatedAt: { timestampValue: now },
          lastMessageAt: { timestampValue: now },
          lastMessagePreview: { stringValue: "" }
        }
      })
    }
  );
  await firestoreJson(response, "Chat creation");
  return jsonResponse({ chatId, memberUids: [uid, ...invitedUids] }, 201, getCorsHeaders(request, env));
}
__name(createChat, "createChat");
async function readJsonBody(request) {
  const bodyBytes = await readLimitedBody(request, 32 * 1024);
  let body;
  try {
    body = JSON.parse(new TextDecoder().decode(bodyBytes));
  } catch {
    throw new ApiError(400, "The request is not valid JSON.");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new ApiError(400, "The request body must be a JSON object.");
  }
  return body;
}
__name(readJsonBody, "readJsonBody");
async function updateGroupDetails(request, env, uid, chatId, corsHeaders) {
  const { document } = await requireGroupManager(chatId, uid, env);
  const body = await readJsonBody(request);
  const fields = {
    updatedAt: { timestampValue: (/* @__PURE__ */ new Date()).toISOString() }
  };
  if ("title" in body) {
    const title = typeof body.title === "string" ? body.title.trim() : "";
    if (!title || title.length > 70) throw new ApiError(400, "Group name must be between 1 and 70 characters.");
    fields.title = { stringValue: title };
  }
  if ("description" in body) {
    const description = typeof body.description === "string" ? body.description.trim() : "";
    if (description.length > 500) throw new ApiError(400, "Group details must be 500 characters or fewer.");
    fields.description = { stringValue: description };
  }
  if (!("title" in body) && !("description" in body)) {
    throw new ApiError(400, "Provide a group name or group details to update.");
  }
  await updateChatFields(chatId, document, env, fields);
  return jsonResponse({ success: true }, 200, corsHeaders);
}
__name(updateGroupDetails, "updateGroupDetails");
async function addChatMembers(request, env, uid, chatId, corsHeaders) {
  const { document } = await requireGroupManager(chatId, uid, env);
  const body = await readJsonBody(request);
  if (!Array.isArray(body.memberEmails) || body.memberEmails.some((email) => typeof email !== "string" || email.length > 254)) {
    throw new ApiError(400, "Invite members as a list of email addresses.");
  }
  const emails = [...new Set(body.memberEmails.map((email) => email.trim().toLowerCase()).filter(Boolean))];
  if (!emails.length) throw new ApiError(400, "Select at least one member to add.");
  const currentMembers = fieldStrings(document, "memberUids");
  if (currentMembers.length + emails.length > MAX_CHAT_MEMBERS) {
    throw new ApiError(400, `A conversation can have up to ${MAX_CHAT_MEMBERS} members.`);
  }
  const queryResponse = await firestoreRequest(env, "documents:runQuery", {
    method: "POST",
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: "users" }],
        where: {
          fieldFilter: {
            field: { fieldPath: "email" },
            op: "IN",
            value: { arrayValue: { values: emails.map((email) => ({ stringValue: email })) } }
          }
        },
        limit: MAX_CHAT_MEMBERS
      }
    })
  });
  const queryResults = await firestoreJson(queryResponse, "Invite lookup");
  const invitedUids = queryResults.map((result) => result.document?.fields?.uid?.stringValue).filter((memberUid) => Boolean(memberUid));
  const invitedEmails = queryResults.map((result) => result.document?.fields?.email?.stringValue).filter((email) => Boolean(email));
  const missingEmail = emails.find((email) => !invitedEmails.includes(email));
  if (missingEmail) throw new ApiError(404, `No JDOK account was found for ${missingEmail}.`);
  if (invitedUids.some((memberUid) => currentMembers.includes(memberUid))) {
    throw new ApiError(400, "One or more selected people are already in this group.");
  }
  const members = [...currentMembers, ...invitedUids];
  await updateChatFields(chatId, document, env, {
    memberUids: stringArrayField(members),
    isGroup: { booleanValue: true },
    updatedAt: { timestampValue: (/* @__PURE__ */ new Date()).toISOString() }
  });
  return jsonResponse({ memberUids: members }, 200, corsHeaders);
}
__name(addChatMembers, "addChatMembers");
async function removeChatMember(env, actorUid, chatId, memberUid, corsHeaders) {
  const { createdBy, document } = await requireChatMember(chatId, actorUid, env);
  const members = fieldStrings(document, "memberUids");
  const admins = fieldStrings(document, "adminUids");
  const isGroup = fieldBoolean(document, "isGroup") || members.length > 2;
  if (!members.includes(memberUid)) throw new ApiError(404, "That member is no longer in this conversation.");
  if (actorUid !== memberUid) {
    if (!isGroup || actorUid !== createdBy && !admins.includes(actorUid)) {
      throw new ApiError(403, "Only a group admin can remove other members.");
    }
    if (memberUid === createdBy) throw new ApiError(403, "The group creator cannot be removed.");
    if (admins.includes(memberUid) && actorUid !== createdBy) {
      throw new ApiError(403, "Only the group creator can remove another admin.");
    }
  }
  const remainingMembers = members.filter((uid) => uid !== memberUid);
  const remainingAdmins = admins.filter((uid) => uid !== memberUid);
  const nextCreator = memberUid === createdBy ? remainingAdmins.find((uid) => remainingMembers.includes(uid)) ?? remainingMembers[0] ?? createdBy : createdBy;
  await updateChatFields(chatId, document, env, {
    memberUids: stringArrayField(remainingMembers),
    adminUids: stringArrayField(remainingAdmins.filter((uid) => uid !== nextCreator)),
    createdBy: { stringValue: nextCreator },
    updatedAt: { timestampValue: (/* @__PURE__ */ new Date()).toISOString() }
  });
  return jsonResponse({ memberUids: remainingMembers }, 200, corsHeaders);
}
__name(removeChatMember, "removeChatMember");
async function setGroupAdmin(request, env, actorUid, chatId, memberUid, corsHeaders) {
  const { createdBy, document, members, admins } = await requireGroupManager(chatId, actorUid, env);
  if (createdBy !== actorUid) throw new ApiError(403, "Only the group creator can change admin roles.");
  if (!members.includes(memberUid)) throw new ApiError(404, "That member is no longer in this group.");
  if (memberUid === createdBy) throw new ApiError(400, "The group creator is already the group owner.");
  const body = await readJsonBody(request);
  if (typeof body.admin !== "boolean") throw new ApiError(400, "Choose whether this member should be an admin.");
  const nextAdmins = body.admin ? [.../* @__PURE__ */ new Set([...admins, memberUid])] : admins.filter((uid) => uid !== memberUid);
  await updateChatFields(chatId, document, env, {
    adminUids: stringArrayField(nextAdmins),
    updatedAt: { timestampValue: (/* @__PURE__ */ new Date()).toISOString() }
  });
  return jsonResponse({ adminUids: nextAdmins }, 200, corsHeaders);
}
__name(setGroupAdmin, "setGroupAdmin");
async function transferGroupCreator(request, env, actorUid, chatId, corsHeaders) {
  const { createdBy, document, members, admins } = await requireGroupManager(chatId, actorUid, env);
  if (createdBy !== actorUid) throw new ApiError(403, "Only the current group creator can transfer ownership.");
  const body = await readJsonBody(request);
  const nextCreator = typeof body.memberUid === "string" ? body.memberUid : "";
  if (!members.includes(nextCreator) || nextCreator === createdBy) {
    throw new ApiError(400, "Choose another current group member as the new creator.");
  }
  await updateChatFields(chatId, document, env, {
    createdBy: { stringValue: nextCreator },
    adminUids: stringArrayField([...new Set([...admins, createdBy].filter((uid) => uid !== nextCreator))]),
    updatedAt: { timestampValue: (/* @__PURE__ */ new Date()).toISOString() }
  });
  return jsonResponse({ createdBy: nextCreator }, 200, corsHeaders);
}
__name(transferGroupCreator, "transferGroupCreator");
async function deleteChatForEveryone(env, uid, chatId, corsHeaders) {
  const { createdBy, document } = await requireChatMember(chatId, uid, env);
  if (createdBy !== uid) throw new ApiError(403, "Only the group creator can delete this group for everyone.");
  await updateChatFields(chatId, document, env, {
    memberUids: stringArrayField([]),
    deleted: { booleanValue: true },
    updatedAt: { timestampValue: (/* @__PURE__ */ new Date()).toISOString() }
  });
  return jsonResponse({ success: true }, 200, corsHeaders);
}
__name(deleteChatForEveryone, "deleteChatForEveryone");
async function cleanupPreviousImage(oldFileId, newFileId, env) {
  if (!oldFileId || oldFileId === newFileId) return "";
  try {
    await deleteDriveImage(oldFileId, env);
    return "";
  } catch (error) {
    console.error("Previous profile or group image remains in Drive", error instanceof Error ? error.message : "Unknown error");
    return "The new image was saved, but the previous image could not be removed from Drive.";
  }
}
__name(cleanupPreviousImage, "cleanupPreviousImage");
async function cleanupFailedImageUpload(fileId, env) {
  try {
    await deleteDriveImage(fileId, env);
  } catch (error) {
    console.error("Unattached profile or group image could not be removed from Drive", error instanceof Error ? error.message : "Unknown error");
  }
}
__name(cleanupFailedImageUpload, "cleanupFailedImageUpload");
async function updateUserProfile(request, env, uid, corsHeaders) {
  const body = await readJsonBody(request);
  const displayName = typeof body.displayName === "string" ? body.displayName.trim() : "";
  const about = typeof body.about === "string" ? body.about.trim() : "";
  if (!displayName || displayName.length > 100) {
    throw new ApiError(400, "Your display name must be between 1 and 100 characters.");
  }
  if (about.length > 200) throw new ApiError(400, "Your profile details must be 200 characters or fewer.");
  const userDocument = await readUserDocument(uid, env);
  await updateUserFields(uid, userDocument, env, {
    displayName: { stringValue: displayName },
    about: { stringValue: about },
    updatedAt: { timestampValue: (/* @__PURE__ */ new Date()).toISOString() }
  });
  return jsonResponse({ success: true }, 200, corsHeaders);
}
__name(updateUserProfile, "updateUserProfile");
async function uploadUserPhoto(request, env, uid, corsHeaders) {
  const userDocument = await readUserDocument(uid, env);
  const previousFileId = fieldString(userDocument, "photoFileId");
  const image = await uploadPrivateImage(request, env, uid, "profile");
  try {
    await updateUserFields(uid, userDocument, env, {
      photoFileId: { stringValue: image.fileId },
      photoMimeType: { stringValue: image.mimeType },
      updatedAt: { timestampValue: (/* @__PURE__ */ new Date()).toISOString() }
    });
  } catch (error) {
    await cleanupFailedImageUpload(image.fileId, env);
    throw error;
  }
  const cleanupWarning = await cleanupPreviousImage(previousFileId, image.fileId, env);
  return jsonResponse({ photoFileId: image.fileId, cleanupWarning }, 200, corsHeaders);
}
__name(uploadUserPhoto, "uploadUserPhoto");
async function removeUserPhoto(env, uid, corsHeaders) {
  const userDocument = await readUserDocument(uid, env);
  const previousFileId = fieldString(userDocument, "photoFileId");
  await updateUserFields(uid, userDocument, env, {
    photoFileId: { stringValue: "" },
    photoMimeType: { stringValue: "" },
    updatedAt: { timestampValue: (/* @__PURE__ */ new Date()).toISOString() }
  });
  const cleanupWarning = await cleanupPreviousImage(previousFileId, "", env);
  return jsonResponse({ success: true, cleanupWarning }, 200, corsHeaders);
}
__name(removeUserPhoto, "removeUserPhoto");
async function downloadUserPhoto(request, env, corsHeaders) {
  await authenticate(request, env);
  const url = new URL(request.url);
  const profileUid = url.searchParams.get("uid") ?? "";
  const requestedFileId = url.searchParams.get("photoFileId") ?? "";
  const userDocument = await readUserDocument(profileUid, env);
  const fileId = fieldString(userDocument, "photoFileId");
  if (!fileId || fileId !== requestedFileId) throw new ApiError(404, "No profile photo has been set.");
  return serveDriveImage(fileId, fieldString(userDocument, "photoMimeType"), env, corsHeaders);
}
__name(downloadUserPhoto, "downloadUserPhoto");
async function uploadGroupPhoto(request, env, uid, chatId, corsHeaders) {
  const { document } = await requireGroupManager(chatId, uid, env);
  const previousFileId = fieldString(document, "groupPhotoFileId");
  const image = await uploadPrivateImage(request, env, uid, "group");
  try {
    await updateChatFields(chatId, document, env, {
      groupPhotoFileId: { stringValue: image.fileId },
      groupPhotoMimeType: { stringValue: image.mimeType },
      updatedAt: { timestampValue: (/* @__PURE__ */ new Date()).toISOString() }
    });
  } catch (error) {
    await cleanupFailedImageUpload(image.fileId, env);
    throw error;
  }
  const cleanupWarning = await cleanupPreviousImage(previousFileId, image.fileId, env);
  return jsonResponse({ photoFileId: image.fileId, cleanupWarning }, 200, corsHeaders);
}
__name(uploadGroupPhoto, "uploadGroupPhoto");
async function removeGroupPhoto(env, uid, chatId, corsHeaders) {
  const { document } = await requireGroupManager(chatId, uid, env);
  const previousFileId = fieldString(document, "groupPhotoFileId");
  await updateChatFields(chatId, document, env, {
    groupPhotoFileId: { stringValue: "" },
    groupPhotoMimeType: { stringValue: "" },
    updatedAt: { timestampValue: (/* @__PURE__ */ new Date()).toISOString() }
  });
  const cleanupWarning = await cleanupPreviousImage(previousFileId, "", env);
  return jsonResponse({ success: true, cleanupWarning }, 200, corsHeaders);
}
__name(removeGroupPhoto, "removeGroupPhoto");
async function downloadGroupPhoto(request, env, uid, chatId, corsHeaders) {
  const { document } = await requireChatMember(chatId, uid, env);
  const requestedFileId = new URL(request.url).searchParams.get("photoFileId") ?? "";
  const fileId = fieldString(document, "groupPhotoFileId");
  if (!fileId || fileId !== requestedFileId) throw new ApiError(404, "No group photo has been set.");
  return serveDriveImage(fileId, fieldString(document, "groupPhotoMimeType"), env, corsHeaders);
}
__name(downloadGroupPhoto, "downloadGroupPhoto");
function cleanFilename(rawName) {
  const normalized = rawName.normalize("NFKC").replace(/[\\/]/g, "_").trim();
  return (normalized || "upload").slice(0, 160);
}
__name(cleanFilename, "cleanFilename");
function uploadMimeType(contentType, filename) {
  const declaredType = contentType?.split(";")[0].trim().toLowerCase() ?? "";
  if (declaredType && declaredType !== "application/octet-stream") return declaredType;
  const extension = filename.split(".").pop()?.toLowerCase();
  const mimeTypes = {
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
    webp: "image/webp",
    gif: "image/gif",
    mp4: "video/mp4",
    webm: "video/webm",
    pdf: "application/pdf",
    txt: "text/plain",
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  };
  return extension && mimeTypes[extension] || declaredType || "application/octet-stream";
}
__name(uploadMimeType, "uploadMimeType");
function makeMultipartBody(source, boundary, metadata, mimeType) {
  const reader = source.getReader();
  const encoder = new TextEncoder();
  const prefix = encoder.encode(
    `--${boundary}\r
Content-Type: application/json; charset=UTF-8\r
\r
${JSON.stringify(metadata)}\r
--${boundary}\r
Content-Type: ${mimeType}\r
\r
`
  );
  const suffix = encoder.encode(`\r
--${boundary}--`);
  const tracker = { size: 0 };
  let state = "prefix";
  const stream = new ReadableStream({
    async pull(controller) {
      if (state === "prefix") {
        state = "file";
        controller.enqueue(prefix);
        return;
      }
      if (state === "file") {
        try {
          const { done, value } = await reader.read();
          if (done) {
            if (tracker.size === 0) {
              tracker.failure = new ApiError(400, "The upload is empty.");
              controller.error(tracker.failure);
              return;
            }
            state = "suffix";
            controller.enqueue(suffix);
            return;
          }
          tracker.size += value.byteLength;
          if (tracker.size > MAX_UPLOAD_BYTES) {
            tracker.failure = new ApiError(413, "Files must be 20 MB or smaller.");
            await reader.cancel();
            controller.error(tracker.failure);
            return;
          }
          controller.enqueue(value);
        } catch (error) {
          controller.error(error);
        }
        return;
      }
      if (state === "suffix") {
        state = "closed";
        controller.close();
        return;
      }
      controller.close();
    },
    async cancel(reason) {
      await reader.cancel(reason);
    }
  });
  return { stream, tracker };
}
__name(makeMultipartBody, "makeMultipartBody");
async function getDriveAccessToken(env) {
  if (driveAccessToken && driveAccessToken.expiresAt > Date.now() + 6e4) {
    return driveAccessToken.value;
  }
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.DRIVE_OAUTH_CLIENT_ID,
      client_secret: env.DRIVE_OAUTH_CLIENT_SECRET,
      refresh_token: env.DRIVE_OAUTH_REFRESH_TOKEN,
      grant_type: "refresh_token"
    })
  });
  if (!response.ok) {
    console.error("Google Drive token refresh failed", response.status);
    throw new ApiError(502, "JDOK could not connect to its shared Drive.");
  }
  const result = await response.json();
  if (!result.access_token) throw new ApiError(502, "Google Drive did not issue an access token.");
  driveAccessToken = {
    value: result.access_token,
    expiresAt: Date.now() + (result.expires_in ?? 3600) * 1e3
  };
  return driveAccessToken.value;
}
__name(getDriveAccessToken, "getDriveAccessToken");
async function uploadPrivateImage(request, env, uid, category) {
  const mimeType = request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() ?? "";
  if (!ALLOWED_AVATAR_TYPES.has(mimeType)) {
    throw new ApiError(400, "Choose a JPEG, PNG, or WebP image.");
  }
  const bytes = await readLimitedBody(request, MAX_AVATAR_BYTES);
  if (!bytes.byteLength) throw new ApiError(400, "The image upload is empty.");
  const boundary = `jdok-${crypto.randomUUID()}`;
  const source = new ReadableStream({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    }
  });
  const { stream } = makeMultipartBody(
    source,
    boundary,
    { name: `jdok-${category}-${uid}-${crypto.randomUUID()}`, parents: [env.DRIVE_FOLDER_ID] },
    mimeType
  );
  const accessToken = await getDriveAccessToken(env);
  const response = await fetch(
    "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": `multipart/related; boundary=${boundary}`
      },
      body: stream
    }
  );
  if (!response.ok) {
    console.error("Google Drive avatar upload failed", response.status);
    throw new ApiError(502, "The image could not be stored in the shared Drive.");
  }
  const file = await response.json();
  if (!file.id) throw new ApiError(502, "Google Drive did not return an image ID.");
  return { fileId: file.id, mimeType };
}
__name(uploadPrivateImage, "uploadPrivateImage");
async function deleteDriveImage(fileId, env) {
  if (!fileId) return;
  const accessToken = await getDriveAccessToken(env);
  const response = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  if (!response.ok && response.status !== 404) {
    console.error("Google Drive avatar cleanup failed", response.status);
    throw new ApiError(502, "The image was updated, but the previous Drive image could not be removed.");
  }
}
__name(deleteDriveImage, "deleteDriveImage");
async function serveDriveImage(fileId, mimeType, env, corsHeaders) {
  if (!fileId) throw new ApiError(404, "No profile or group photo has been set.");
  const accessToken = await getDriveAccessToken(env);
  const response = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (!response.ok) {
    console.error("Google Drive avatar download failed", response.status);
    throw new ApiError(502, "The image could not be loaded from the shared Drive.");
  }
  const headers = new Headers(corsHeaders);
  headers.set("Content-Type", ALLOWED_AVATAR_TYPES.has(mimeType) ? mimeType : "application/octet-stream");
  headers.set("Cache-Control", "private, no-store");
  headers.set("X-Content-Type-Options", "nosniff");
  return new Response(response.body, { headers });
}
__name(serveDriveImage, "serveDriveImage");
async function uploadFile(request, env, uid, corsHeaders) {
  const chatId = new URL(request.url).searchParams.get("chatId") ?? "";
  await requireChatMember(chatId, uid, env);
  const encodedName = request.headers.get("X-File-Name");
  if (!encodedName) throw new ApiError(400, "File name is required.");
  let originalName;
  try {
    originalName = decodeURIComponent(encodedName);
  } catch {
    throw new ApiError(400, "File name is invalid.");
  }
  const name = cleanFilename(originalName);
  const mimeType = uploadMimeType(request.headers.get("Content-Type"), name);
  if (!ALLOWED_MIME_TYPES.has(mimeType)) throw new ApiError(400, "This file type is not supported.");
  const declaredLength = Number(request.headers.get("Content-Length") ?? 0);
  if (declaredLength > MAX_UPLOAD_BYTES) throw new ApiError(413, "Files must be 20 MB or smaller.");
  if (!request.body) throw new ApiError(400, "The upload is empty.");
  const boundary = `jdok-${crypto.randomUUID()}`;
  const { stream, tracker } = makeMultipartBody(
    request.body,
    boundary,
    { name, parents: [env.DRIVE_FOLDER_ID] },
    mimeType
  );
  let driveFileId = "";
  try {
    const accessToken = await getDriveAccessToken(env);
    const response = await fetch(
      "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,size",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": `multipart/related; boundary=${boundary}`
        },
        body: stream
      }
    );
    if (!response.ok) {
      console.error("Google Drive upload failed", response.status);
      if (tracker.failure) throw tracker.failure;
      throw new ApiError(502, "The file could not be stored in the shared Drive.");
    }
    const file = await response.json();
    if (!file.id) throw new ApiError(502, "Google Drive did not return a file ID.");
    driveFileId = file.id;
    const fileMetadata = {
      name,
      mimeType,
      size: tracker.size,
      uploadedBy: uid
    };
    const metadataResponse = await firestoreRequest(
      env,
      `documents/chats/${encodeURIComponent(chatId)}/files?documentId=${encodeURIComponent(driveFileId)}`,
      {
        method: "POST",
        body: JSON.stringify({
          fields: {
            fileId: { stringValue: driveFileId },
            name: { stringValue: fileMetadata.name },
            mimeType: { stringValue: fileMetadata.mimeType },
            size: { integerValue: String(fileMetadata.size) },
            uploadedBy: { stringValue: uid },
            createdAt: { timestampValue: (/* @__PURE__ */ new Date()).toISOString() }
          }
        })
      }
    );
    await firestoreJson(metadataResponse, "File metadata creation");
    return jsonResponse({
      id: driveFileId,
      name,
      mimeType,
      size: fileMetadata.size
    }, 201, corsHeaders);
  } catch (error) {
    if (tracker.failure) throw tracker.failure;
    if (driveFileId) {
      const accessToken = await getDriveAccessToken(env);
      const cleanup = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveFileId)}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${accessToken}` }
      });
      if (!cleanup.ok) console.error("Could not clean up an unrecorded Drive upload", cleanup.status);
    }
    throw error;
  }
}
__name(uploadFile, "uploadFile");
async function getFileMetadata(chatId, fileId, env) {
  if (!fileId || fileId.length > 200) throw new ApiError(400, "A valid file ID is required.");
  const response = await firestoreRequest(
    env,
    `documents/chats/${encodeURIComponent(chatId)}/files/${encodeURIComponent(fileId)}`
  );
  const document = await firestoreJson(response, "File metadata lookup");
  const size = Number(document.fields?.size?.integerValue ?? 0);
  return {
    name: fieldString(document, "name"),
    mimeType: fieldString(document, "mimeType"),
    size,
    uploadedBy: fieldString(document, "uploadedBy")
  };
}
__name(getFileMetadata, "getFileMetadata");
async function downloadFile(request, env, uid, corsHeaders) {
  const url = new URL(request.url);
  const chatId = url.searchParams.get("chatId") ?? "";
  const fileId = url.searchParams.get("fileId") ?? "";
  await requireChatMember(chatId, uid, env);
  const file = await getFileMetadata(chatId, fileId, env);
  const accessToken = await getDriveAccessToken(env);
  const response = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`, {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  if (!response.ok) {
    console.error("Google Drive download failed", response.status);
    throw new ApiError(502, "The file could not be downloaded from the shared Drive.");
  }
  const headers = new Headers(corsHeaders);
  headers.set("Content-Type", file.mimeType || "application/octet-stream");
  headers.set("Content-Disposition", `attachment; filename="download"; filename*=UTF-8''${encodeURIComponent(cleanFilename(file.name))}`);
  headers.set("Cache-Control", "private, no-store");
  headers.set("X-Content-Type-Options", "nosniff");
  return new Response(response.body, { headers });
}
__name(downloadFile, "downloadFile");
async function deleteFile(request, env, uid, corsHeaders) {
  const url = new URL(request.url);
  const chatId = url.searchParams.get("chatId") ?? "";
  const fileId = url.searchParams.get("fileId") ?? "";
  const chat = await requireChatMember(chatId, uid, env);
  const file = await getFileMetadata(chatId, fileId, env);
  if (file.uploadedBy !== uid && chat.createdBy !== uid) {
    throw new ApiError(403, "Only the uploader or conversation creator can delete this file.");
  }
  const accessToken = await getDriveAccessToken(env);
  const driveResponse = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  if (!driveResponse.ok) {
    console.error("Google Drive delete failed", driveResponse.status);
    throw new ApiError(502, "The file could not be deleted from the shared Drive.");
  }
  const firestoreResponse = await firestoreRequest(
    env,
    `documents/chats/${encodeURIComponent(chatId)}/files/${encodeURIComponent(fileId)}`,
    { method: "DELETE" }
  );
  if (!firestoreResponse.ok) {
    console.error("File metadata deletion failed", firestoreResponse.status);
    throw new ApiError(502, "The file was removed from Drive, but its chat record could not be cleared.");
  }
  return new Response(null, { status: 204, headers: corsHeaders });
}
__name(deleteFile, "deleteFile");
var src_default = {
  async fetch(request, env) {
    let corsHeaders;
    try {
      corsHeaders = getCorsHeaders(request, env);
    } catch (error) {
      if (error instanceof ApiError) return jsonResponse({ error: error.message }, error.status, new Headers());
      throw error;
    }
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
    try {
      const url = new URL(request.url);
      if (request.method === "POST" && url.pathname === "/chats") {
        const { uid } = await authenticate(request, env);
        return await createChat(request, env, uid);
      }
      if (request.method === "PATCH" && url.pathname === "/profile") {
        const { uid } = await authenticate(request, env);
        return await updateUserProfile(request, env, uid, corsHeaders);
      }
      if (url.pathname === "/profile/photo") {
        if (request.method === "GET") return await downloadUserPhoto(request, env, corsHeaders);
        const { uid } = await authenticate(request, env);
        if (request.method === "POST") return await uploadUserPhoto(request, env, uid, corsHeaders);
        if (request.method === "DELETE") return await removeUserPhoto(env, uid, corsHeaders);
      }
      const groupPhotoRoute = url.pathname.match(/^\/chats\/([^/]+)\/photo$/);
      if (groupPhotoRoute) {
        const { uid } = await authenticate(request, env);
        const chatId = decodeURIComponent(groupPhotoRoute[1]);
        if (request.method === "GET") return await downloadGroupPhoto(request, env, uid, chatId, corsHeaders);
        if (request.method === "POST") return await uploadGroupPhoto(request, env, uid, chatId, corsHeaders);
        if (request.method === "DELETE") return await removeGroupPhoto(env, uid, chatId, corsHeaders);
      }
      const creatorRoute = url.pathname.match(/^\/chats\/([^/]+)\/creator$/);
      if (creatorRoute && request.method === "POST") {
        const { uid } = await authenticate(request, env);
        return await transferGroupCreator(request, env, uid, decodeURIComponent(creatorRoute[1]), corsHeaders);
      }
      const chatRoute = url.pathname.match(/^\/chats\/([^/]+)(?:\/members(?:\/([^/]+))?)?$/);
      if (chatRoute) {
        const { uid } = await authenticate(request, env);
        const chatId = decodeURIComponent(chatRoute[1]);
        const memberUid = chatRoute[2] ? decodeURIComponent(chatRoute[2]) : "";
        if (request.method === "PATCH" && !url.pathname.includes("/members")) {
          return await updateGroupDetails(request, env, uid, chatId, corsHeaders);
        }
        if (request.method === "POST" && url.pathname.endsWith("/members")) {
          return await addChatMembers(request, env, uid, chatId, corsHeaders);
        }
        if (request.method === "PATCH" && memberUid) {
          return await setGroupAdmin(request, env, uid, chatId, memberUid, corsHeaders);
        }
        if (request.method === "DELETE" && memberUid) {
          return await removeChatMember(env, uid, chatId, memberUid, corsHeaders);
        }
        if (request.method === "DELETE" && !url.pathname.includes("/members")) {
          return await deleteChatForEveryone(env, uid, chatId, corsHeaders);
        }
      }
      if (request.method === "POST" && url.pathname === "/media/upload") {
        const { uid } = await authenticate(request, env);
        return await uploadFile(request, env, uid, corsHeaders);
      }
      if (request.method === "GET" && url.pathname === "/media/download") {
        const { uid } = await authenticate(request, env);
        return await downloadFile(request, env, uid, corsHeaders);
      }
      if (request.method === "DELETE" && url.pathname === "/media/delete") {
        const { uid } = await authenticate(request, env);
        return await deleteFile(request, env, uid, corsHeaders);
      }
      return jsonResponse({ error: "API route not found." }, 404, corsHeaders);
    } catch (error) {
      if (error instanceof ApiError) {
        return jsonResponse({ error: error.message }, error.status, corsHeaders);
      }
      console.error("JDOK API request failed", error instanceof Error ? error.message : "Unknown error");
      return jsonResponse({ error: "The request could not be completed. Please try again." }, 500, corsHeaders);
    }
  }
};

// node_modules/wrangler/templates/middleware/middleware-ensure-req-body-drained.ts
var drainBody = /* @__PURE__ */ __name(async (request, env, _ctx, middlewareCtx) => {
  try {
    return await middlewareCtx.next(request, env);
  } finally {
    try {
      if (request.body !== null && !request.bodyUsed) {
        const reader = request.body.getReader();
        while (!(await reader.read()).done) {
        }
      }
    } catch (e) {
      console.error("Failed to drain the unused request body.", e);
    }
  }
}, "drainBody");
var middleware_ensure_req_body_drained_default = drainBody;

// node_modules/wrangler/templates/middleware/middleware-miniflare3-json-error.ts
function reduceError(e) {
  return {
    name: e?.name,
    message: e?.message ?? String(e),
    stack: e?.stack,
    cause: e?.cause === void 0 ? void 0 : reduceError(e.cause)
  };
}
__name(reduceError, "reduceError");
var jsonError = /* @__PURE__ */ __name(async (request, env, _ctx, middlewareCtx) => {
  try {
    return await middlewareCtx.next(request, env);
  } catch (e) {
    const error = reduceError(e);
    const body = JSON.stringify(error);
    const headers = {
      "Content-Type": "application/json",
      "MF-Experimental-Error-Stack": "true"
    };
    const encoded = encodeURIComponent(body);
    if (encoded.length <= 8192) {
      headers["MF-Experimental-Error-Stack-Payload"] = encoded;
    }
    return new Response(body, { status: 500, headers });
  }
}, "jsonError");
var middleware_miniflare3_json_error_default = jsonError;

// .wrangler/tmp/bundle-WN7P7W/middleware-insertion-facade.js
var __INTERNAL_WRANGLER_MIDDLEWARE__ = [
  middleware_ensure_req_body_drained_default,
  middleware_miniflare3_json_error_default
];
var middleware_insertion_facade_default = src_default;

// node_modules/wrangler/templates/middleware/common.ts
var __facade_middleware__ = [];
function __facade_register__(...args) {
  __facade_middleware__.push(...args.flat());
}
__name(__facade_register__, "__facade_register__");
function __facade_invokeChain__(request, env, ctx, dispatch, middlewareChain) {
  const [head, ...tail] = middlewareChain;
  const middlewareCtx = {
    dispatch,
    next(newRequest, newEnv) {
      return __facade_invokeChain__(newRequest, newEnv, ctx, dispatch, tail);
    }
  };
  return head(request, env, ctx, middlewareCtx);
}
__name(__facade_invokeChain__, "__facade_invokeChain__");
function __facade_invoke__(request, env, ctx, dispatch, finalMiddleware) {
  return __facade_invokeChain__(request, env, ctx, dispatch, [
    ...__facade_middleware__,
    finalMiddleware
  ]);
}
__name(__facade_invoke__, "__facade_invoke__");

// .wrangler/tmp/bundle-WN7P7W/middleware-loader.entry.ts
var __Facade_ScheduledController__ = class ___Facade_ScheduledController__ {
  constructor(scheduledTime, cron, noRetry) {
    this.scheduledTime = scheduledTime;
    this.cron = cron;
    this.#noRetry = noRetry;
  }
  scheduledTime;
  cron;
  static {
    __name(this, "__Facade_ScheduledController__");
  }
  #noRetry;
  noRetry() {
    if (!(this instanceof ___Facade_ScheduledController__)) {
      throw new TypeError("Illegal invocation");
    }
    this.#noRetry();
  }
};
function wrapExportedHandler(worker) {
  if (__INTERNAL_WRANGLER_MIDDLEWARE__ === void 0 || __INTERNAL_WRANGLER_MIDDLEWARE__.length === 0) {
    return worker;
  }
  for (const middleware of __INTERNAL_WRANGLER_MIDDLEWARE__) {
    __facade_register__(middleware);
  }
  const fetchDispatcher = /* @__PURE__ */ __name(function(request, env, ctx) {
    if (worker.fetch === void 0) {
      throw new Error("Handler does not export a fetch() function.");
    }
    return worker.fetch(request, env, ctx);
  }, "fetchDispatcher");
  return {
    ...worker,
    fetch(request, env, ctx) {
      const dispatcher = /* @__PURE__ */ __name(function(type, init) {
        if (type === "scheduled" && worker.scheduled !== void 0) {
          const controller = new __Facade_ScheduledController__(
            Date.now(),
            init.cron ?? "",
            () => {
            }
          );
          return worker.scheduled(controller, env, ctx);
        }
      }, "dispatcher");
      return __facade_invoke__(request, env, ctx, dispatcher, fetchDispatcher);
    }
  };
}
__name(wrapExportedHandler, "wrapExportedHandler");
function wrapWorkerEntrypoint(klass) {
  if (__INTERNAL_WRANGLER_MIDDLEWARE__ === void 0 || __INTERNAL_WRANGLER_MIDDLEWARE__.length === 0) {
    return klass;
  }
  for (const middleware of __INTERNAL_WRANGLER_MIDDLEWARE__) {
    __facade_register__(middleware);
  }
  return class extends klass {
    #fetchDispatcher = /* @__PURE__ */ __name((request, env, ctx) => {
      this.env = env;
      this.ctx = ctx;
      if (super.fetch === void 0) {
        throw new Error("Entrypoint class does not define a fetch() function.");
      }
      return super.fetch(request);
    }, "#fetchDispatcher");
    #dispatcher = /* @__PURE__ */ __name((type, init) => {
      if (type === "scheduled" && super.scheduled !== void 0) {
        const controller = new __Facade_ScheduledController__(
          Date.now(),
          init.cron ?? "",
          () => {
          }
        );
        return super.scheduled(controller);
      }
    }, "#dispatcher");
    fetch(request) {
      return __facade_invoke__(
        request,
        this.env,
        this.ctx,
        this.#dispatcher,
        this.#fetchDispatcher
      );
    }
  };
}
__name(wrapWorkerEntrypoint, "wrapWorkerEntrypoint");
var WRAPPED_ENTRY;
if (typeof middleware_insertion_facade_default === "object") {
  WRAPPED_ENTRY = wrapExportedHandler(middleware_insertion_facade_default);
} else if (typeof middleware_insertion_facade_default === "function") {
  WRAPPED_ENTRY = wrapWorkerEntrypoint(middleware_insertion_facade_default);
}
var middleware_loader_entry_default = WRAPPED_ENTRY;
export {
  __INTERNAL_WRANGLER_MIDDLEWARE__,
  middleware_loader_entry_default as default
};
//# sourceMappingURL=index.js.map
