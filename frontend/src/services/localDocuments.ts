import { api } from '../api/client'
import type { Property } from '../types'

export type OccupantDocument = {
  id: string
  owner_id: string
  property_id: string
  guest_id: string | null
  resident_id: string | null
  original_filename: string
  content_type: string
  file_size: number
  relative_path: string
  status: 'active' | 'deleted' | 'legacy'
  uploaded_at: string
  retention_deadline: string | null
}

const DATABASE_NAME = 'propertymanager-local-documents'
const STORE_NAME = 'directory-handles'
const MAX_FILE_SIZE = 5 * 1024 * 1024
const ALLOWED_MIME_TYPES = new Set(['application/pdf', 'image/jpeg', 'image/png'])

type PermissionDirectoryHandle = FileSystemDirectoryHandle & {
  queryPermission: (descriptor: { mode: 'readwrite' }) => Promise<PermissionState>
}

function queryFolderPermission(handle: FileSystemDirectoryHandle): Promise<PermissionState> {
  return (handle as PermissionDirectoryHandle).queryPermission({ mode: 'readwrite' })
}

type DirectoryPickerWindow = Window & {
  showDirectoryPicker?: (options: { mode: 'readwrite' }) => Promise<FileSystemDirectoryHandle>
}

function openHandleDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, 1)
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME, { keyPath: 'ownerId' })
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('Unable to open local document settings'))
  })
}

async function storeDirectoryHandle(ownerId: string, handle: FileSystemDirectoryHandle) {
  const db = await openHandleDatabase()
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readwrite')
    transaction.objectStore(STORE_NAME).put({ ownerId, handle })
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error ?? new Error('Unable to save folder permission'))
  })
  db.close()
}

async function getDirectoryHandle(ownerId: string): Promise<FileSystemDirectoryHandle | null> {
  const db = await openHandleDatabase()
  const handle = await new Promise<FileSystemDirectoryHandle | null>((resolve, reject) => {
    const request = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).get(ownerId)
    request.onsuccess = () => resolve((request.result?.handle as FileSystemDirectoryHandle | undefined) ?? null)
    request.onerror = () => reject(request.error ?? new Error('Unable to read saved folder permission'))
  })
  db.close()
  return handle
}

export async function selectLocalDocumentFolder(ownerId: string): Promise<void> {
  const picker = (window as DirectoryPickerWindow).showDirectoryPicker
  if (!picker) {
    throw new Error('Local folder access is not supported in this browser. Use the latest Chrome or Edge on desktop.')
  }
  // Call the picker directly from the button click so the browser's user-gesture
  // requirement is satisfied.
  const handle = await picker({ mode: 'readwrite' })
  const existing = await getDirectoryHandle(ownerId)
  if (existing && !(await existing.isSameEntry(handle))) {
    throw new Error('Select the original document folder. Changing folders requires moving the existing documents first.')
  }
  await storeDirectoryHandle(ownerId, handle)
  await handle.getDirectoryHandle('PropertyManager', { create: true })
}

export async function hasLocalDocumentFolder(ownerId: string): Promise<boolean> {
  const handle = await getDirectoryHandle(ownerId)
  if (!handle) return false
  try {
    return (await queryFolderPermission(handle)) === 'granted'
  } catch {
    return false
  }
}

async function requireGrantedFolder(ownerId: string): Promise<FileSystemDirectoryHandle> {
  const handle = await getDirectoryHandle(ownerId)
  if (!handle) throw new Error('Select a local document folder before uploading identity documents.')
  const permission = await queryFolderPermission(handle)
  if (permission !== 'granted') {
    throw new Error('Local folder permission is unavailable. Select the document folder again to continue.')
  }
  return handle
}

function safeFolderName(value: string, fallback = 'item'): string {
  return value.normalize('NFKD').replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || fallback
}

function safeFileName(value: string): string {
  return value.normalize('NFKD').replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^\.+/, '').slice(-150) || 'document'
}

function splitFileName(filename: string): { stem: string; extension: string } {
  const safe = safeFileName(filename)
  const dotIndex = safe.lastIndexOf('.')
  if (dotIndex <= 0) return { stem: safe.slice(0, 100) || 'document', extension: '' }
  return {
    stem: safe.slice(0, dotIndex).slice(0, 100) || 'document',
    extension: safe.slice(dotIndex),
  }
}

async function fileExists(directory: FileSystemDirectoryHandle, filename: string): Promise<boolean> {
  try {
    await directory.getFileHandle(filename)
    return true
  } catch (error) {
    if (error instanceof DOMException && error.name === 'NotFoundError') return false
    throw error
  }
}

async function uniqueOccupantFilename(
  directory: FileSystemDirectoryHandle,
  occupantName: string,
  originalFilename: string,
): Promise<string> {
  const namePrefix = safeFolderName(occupantName, 'customer')
  const { stem, extension } = splitFileName(originalFilename)
  const preferred = `${namePrefix}-${stem}${extension}`
  if (!(await fileExists(directory, preferred))) return preferred

  let candidate = `${namePrefix}-${stem}-${crypto.randomUUID().slice(0, 8)}${extension}`
  while (await fileExists(directory, candidate)) {
    candidate = `${namePrefix}-${stem}-${crypto.randomUUID().slice(0, 8)}${extension}`
  }
  return candidate
}

function expectedMimeType(file: File): string {
  const extension = file.name.split('.').pop()?.toLowerCase()
  if (extension === 'pdf') return 'application/pdf'
  if (extension === 'jpg' || extension === 'jpeg') return 'image/jpeg'
  if (extension === 'png') return 'image/png'
  throw new Error(`${file.name}: only PDF, JPG, JPEG and PNG files are supported.`)
}

async function validateDocumentFile(file: File): Promise<string> {
  if (file.size <= 0 || file.size > MAX_FILE_SIZE) {
    throw new Error(`${file.name}: file size must be between 1 byte and 5 MB.`)
  }
  const expected = expectedMimeType(file)
  if (file.type && !ALLOWED_MIME_TYPES.has(file.type)) {
    throw new Error(`${file.name}: unsupported file type.`)
  }
  if (file.type && file.type !== expected) {
    throw new Error(`${file.name}: file extension and MIME type do not match.`)
  }
  const bytes = new Uint8Array(await file.slice(0, 8).arrayBuffer())
  const isPdf = expected === 'application/pdf' && new TextDecoder().decode(bytes.slice(0, 5)) === '%PDF-'
  const isJpeg = expected === 'image/jpeg' && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
  const isPng = expected === 'image/png' && [137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => bytes[index] === value)
  if (!isPdf && !isJpeg && !isPng) {
    throw new Error(`${file.name}: the file contents do not match a supported document format.`)
  }
  return expected
}

export async function validateLocalDocumentFiles(files: File[]): Promise<void> {
  for (const file of files) await validateDocumentFile(file)
}

async function getDirectoryAtPath(
  root: FileSystemDirectoryHandle,
  relativePath: string,
): Promise<{ directory: FileSystemDirectoryHandle; filename: string }> {
  const parts = relativePath.split('/')
  const filename = parts.pop()
  if (!filename || parts.some((part) => !part || part === '.' || part === '..')) {
    throw new Error('The saved document path is invalid.')
  }
  let directory = root
  for (const part of parts) directory = await directory.getDirectoryHandle(part)
  return { directory, filename }
}

export async function saveOccupantDocuments(args: {
  ownerId: string
  property: Property
  occupantType: 'guest' | 'resident'
  occupantId: string
  occupantName: string
  files: File[]
}): Promise<OccupantDocument[]> {
  if (args.files.length === 0) return []
  const selectedRoot = await requireGrantedFolder(args.ownerId)
  const appFolder = await selectedRoot.getDirectoryHandle('PropertyManager', { create: true })
  const propertyFolderName = `${safeFolderName(args.property.name)}-${args.property.id.replaceAll('-', '')}`
  const propertyFolder = await appFolder.getDirectoryHandle(propertyFolderName, { create: true })
  const category = args.occupantType === 'guest' ? 'Customers' : 'Residents'
  const categoryFolder = await propertyFolder.getDirectoryHandle(category, { create: true })
  const saved: OccupantDocument[] = []

  for (const file of args.files) {
    const contentType = await validateDocumentFile(file)
    const storedFilename = await uniqueOccupantFilename(categoryFolder, args.occupantName, file.name)
    const relativePath = [propertyFolderName, category, storedFilename].join('/')
    const fileHandle = await categoryFolder.getFileHandle(storedFilename, { create: true })
    const writable = await fileHandle.createWritable()
    await writable.write(file)
    await writable.close()

    try {
      const metadata = await api<OccupantDocument>(`/properties/${args.property.id}/documents`, {
        method: 'POST',
        body: JSON.stringify({
          guest_id: args.occupantType === 'guest' ? args.occupantId : null,
          resident_id: args.occupantType === 'resident' ? args.occupantId : null,
          original_filename: file.name.slice(0, 255),
          content_type: contentType,
          file_size: file.size,
          relative_path: relativePath,
        }),
      })
      saved.push(metadata)
    } catch (error) {
      try { await categoryFolder.removeEntry(storedFilename) } catch { /* Preserve the original API error. */ }
      throw error
    }
  }
  return saved
}

export async function downloadLocalDocument(ownerId: string, document: OccupantDocument): Promise<void> {
  if (document.status !== 'active') throw new Error('This document is no longer available.')
  const selectedRoot = await requireGrantedFolder(ownerId)
  const appFolder = await selectedRoot.getDirectoryHandle('PropertyManager')
  const { directory, filename } = await getDirectoryAtPath(appFolder, document.relative_path)
  const fileHandle = await directory.getFileHandle(filename)
  const file = await fileHandle.getFile()
  const url = URL.createObjectURL(file)
  const anchor = window.document.createElement('a')
  anchor.href = url
  anchor.download = document.original_filename
  anchor.style.display = 'none'
  window.document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

export async function viewLocalDocument(ownerId: string, document: OccupantDocument): Promise<void> {
  if (document.status !== 'active') throw new Error('This document is no longer available.')
  // Open a tab synchronously from the click before awaiting IndexedDB/file access.
  const preview = window.open('about:blank', '_blank')
  if (!preview) throw new Error('Allow pop-ups for PropertyManager to view documents.')
  try {
    const selectedRoot = await requireGrantedFolder(ownerId)
    const appFolder = await selectedRoot.getDirectoryHandle('PropertyManager')
    const { directory, filename } = await getDirectoryAtPath(appFolder, document.relative_path)
    const fileHandle = await directory.getFileHandle(filename)
    const file = await fileHandle.getFile()
    const url = URL.createObjectURL(file)
    preview.location.href = url
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
  } catch (error) {
    preview.close()
    throw error
  }
}

async function removeLocalFile(ownerId: string, relativePath: string): Promise<boolean> {
  const selectedRoot = await requireGrantedFolder(ownerId)
  let appFolder: FileSystemDirectoryHandle
  try {
    appFolder = await selectedRoot.getDirectoryHandle('PropertyManager')
  } catch (error) {
    if (error instanceof DOMException && error.name === 'NotFoundError') return true
    throw error
  }
  try {
    const { directory, filename } = await getDirectoryAtPath(appFolder, relativePath)
    await directory.removeEntry(filename)
    return true
  } catch (error) {
    if (error instanceof DOMException && error.name === 'NotFoundError') return true
    throw error
  }
}

function todayKey(): string {
  const today = new Date()
  return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
}

/** Called once after an authenticated application session starts. */
export async function runStartupDocumentRetention(ownerId: string): Promise<void> {
  const handle = await getDirectoryHandle(ownerId).catch(() => null)
  if (!handle) return
  // Do not prompt during startup. If permission is not already granted, leave
  // metadata untouched and retry on the next application start.
  if (await queryFolderPermission(handle).catch(() => 'denied') !== 'granted') return

  const documents = await api<OccupantDocument[]>('/documents')
  const today = todayKey()
  for (const document of documents) {
    if (document.status !== 'active' || !document.retention_deadline || document.retention_deadline > today) continue
    try {
      const removed = await removeLocalFile(ownerId, document.relative_path)
      if (removed) {
        await api<OccupantDocument>(`/documents/${document.id}/deleted`, { method: 'PATCH' })
      }
    } catch {
      // Permission, disk and transient errors are retried on the next app start.
    }
  }
}
