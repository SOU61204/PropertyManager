import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, apiBlob, apiMultipart } from '../api/client'

type OccupantDocument = {
  id: string
  original_filename: string
  content_type: string
  file_size: number
  status: 'pending_upload' | 'active' | 'pending_delete'
  uploaded_at: string
  retention_notice_sent_at: string | null
  retention_deadline: string | null
  scheduled_deletion_at: string | null
  legal_hold: boolean
  retention_extension_until: string | null
  pending_delete_reason: string | null
  delete_attempts: number
  last_storage_error: string | null
}

type UploadResult = {
  uploaded: OccupantDocument[]
  failed: { document_id: string; filename: string; message: string }[]
}

type Props = {
  propertyId: string
  subjectType: 'guests' | 'residents'
  subjectId: string
  subjectName: string
  onClose: () => void
}

export function OccupantDocumentsPanel({
  propertyId,
  subjectType,
  subjectId,
  subjectName,
  onClose,
}: Props) {
  const queryClient = useQueryClient()
  const queryKey = ['occupant-documents', propertyId, subjectType, subjectId]
  const [files, setFiles] = useState<File[]>([])
  const [retryFiles, setRetryFiles] = useState<Record<string, File | undefined>>({})
  const [extensionValues, setExtensionValues] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const [preview, setPreview] = useState<{ filename: string; contentType: string; url: string } | null>(null)

  useEffect(() => {
    return () => {
      if (preview) URL.revokeObjectURL(preview.url)
    }
  }, [preview])

  const documentsQuery = useQuery({
    queryKey,
    queryFn: () => api<OccupantDocument[]>(`/properties/${propertyId}/occupant-documents/${subjectType}/${subjectId}`),
  })

  const upload = useMutation({
    mutationFn: async (selected: File[]) => {
      const body = new FormData()
      selected.forEach((file) => body.append('files', file))
      return apiMultipart<UploadResult>(
        `/properties/${propertyId}/occupant-documents/${subjectType}/${subjectId}`,
        body,
        { method: 'POST' },
      )
    },
    onSuccess: (result) => {
      setFiles([])
      setError(result.failed.length
        ? `${result.failed.length} upload${result.failed.length === 1 ? '' : 's'} failed. Retry them below.`
        : '')
      queryClient.invalidateQueries({ queryKey })
      queryClient.invalidateQueries({ queryKey: ['document-retention-notices', propertyId] })
    },
    onError: (reason) => setError(reason instanceof Error ? reason.message : 'Unable to upload documents'),
  })

  const retryUpload = useMutation({
    mutationFn: ({ documentId, file }: { documentId: string; file: File }) => {
      const body = new FormData()
      body.append('file', file)
      return apiMultipart<OccupantDocument>(
        `/properties/${propertyId}/occupant-documents/${documentId}/retry-upload`,
        body,
        { method: 'PUT' },
      )
    },
    onSuccess: (document) => {
      setRetryFiles((current) => ({ ...current, [document.id]: undefined }))
      setError('')
      queryClient.invalidateQueries({ queryKey })
      queryClient.invalidateQueries({ queryKey: ['document-retention-notices', propertyId] })
    },
    onError: (reason) => setError(reason instanceof Error ? reason.message : 'Unable to retry upload'),
  })

  const remove = useMutation({
    mutationFn: (documentId: string) => api<void>(
      `/properties/${propertyId}/occupant-documents/${documentId}`,
      { method: 'DELETE' },
    ),
    onSuccess: () => {
      setError('')
      queryClient.invalidateQueries({ queryKey })
      queryClient.invalidateQueries({ queryKey: ['document-retention-notices', propertyId] })
    },
    onError: (reason) => setError(reason instanceof Error ? reason.message : 'Unable to delete document'),
  })

  const updateRetention = useMutation({
    mutationFn: ({ documentId, values }: {
      documentId: string
      values: { legal_hold?: boolean; retention_extension_until?: string | null }
    }) => api<OccupantDocument>(
      `/properties/${propertyId}/occupant-documents/${documentId}/retention`,
      { method: 'PATCH', body: JSON.stringify(values) },
    ),
    onSuccess: () => {
      setError('')
      queryClient.invalidateQueries({ queryKey })
      queryClient.invalidateQueries({ queryKey: ['document-retention-notices', propertyId] })
    },
    onError: (reason) => setError(reason instanceof Error ? reason.message : 'Unable to update retention'),
  })

  const openPreview = async (document: OccupantDocument) => {
    setError('')
    try {
      const blob = await apiBlob(
        `/properties/${propertyId}/occupant-documents/documents/${document.id}/content`,
      )
      setPreview({
        filename: document.original_filename,
        contentType: document.content_type,
        url: URL.createObjectURL(blob),
      })
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to open document')
    }
  }

  const download = async (document: OccupantDocument) => {
    setError('')
    try {
      const blob = await apiBlob(
        `/properties/${propertyId}/occupant-documents/documents/${document.id}/content`,
      )
      const url = URL.createObjectURL(blob)
      const anchor = window.document.createElement('a')
      anchor.href = url
      anchor.download = document.original_filename
      anchor.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to download document')
    }
  }

  const documents = documentsQuery.data ?? []

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/40" onMouseDown={onClose}>
      <aside
        aria-label={`Documents for ${subjectName}`}
        className="h-full w-full max-w-xl overflow-y-auto bg-white p-5 shadow-xl sm:p-7"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-semibold text-slate-900">Documents</h2>
            <p className="mt-1 text-sm text-slate-500">{subjectName}</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm text-slate-600">Close</button>
        </div>

        <form
          className="mt-6 rounded-xl border border-slate-200 bg-slate-50 p-4"
          onSubmit={(event) => {
            event.preventDefault()
            if (files.length) upload.mutate(files)
          }}
        >
          <label className="block text-sm font-medium text-slate-800">
            Add PDF or image documents
            <input
              type="file"
              multiple
              accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
              onChange={(event) => setFiles(Array.from(event.target.files ?? []))}
              className="mt-2 block w-full text-sm text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-white file:px-3 file:py-2 file:text-sm file:font-medium file:text-indigo-700"
            />
          </label>
          <p className="mt-2 text-xs text-slate-500">PDF, JPG, JPEG, or PNG · Maximum 10 MiB per file · Up to 10 files per upload</p>
          {files.length > 0 && <p className="mt-2 text-xs text-slate-600">{files.length} file{files.length === 1 ? '' : 's'} selected</p>}
          <button
            type="submit"
            disabled={!files.length || upload.isPending}
            className="mt-3 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
          >
            {upload.isPending ? 'Uploading...' : 'Upload documents'}
          </button>
        </form>

        {error && <div role="alert" className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
        {documentsQuery.isLoading && <p className="mt-6 text-sm text-slate-500">Loading documents...</p>}
        {documentsQuery.isError && <p role="alert" className="mt-6 text-sm text-red-700">Unable to load documents.</p>}
        {!documentsQuery.isLoading && !documentsQuery.isError && documents.length === 0 && (
          <p className="mt-6 rounded-lg border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500">No documents uploaded yet.</p>
        )}

        <div className="mt-5 space-y-3">
          {documents.map((document) => (
            <article key={document.id} className="rounded-xl border border-slate-200 p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="break-all text-sm font-semibold text-slate-900">{document.original_filename}</h3>
                  <p className="mt-1 text-xs text-slate-500">
                    {formatSize(document.file_size)} · Uploaded {formatDate(document.uploaded_at)}
                  </p>
                </div>
                <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${
                  document.status === 'active'
                    ? 'bg-emerald-50 text-emerald-700'
                    : document.status === 'pending_upload'
                      ? 'bg-amber-50 text-amber-700'
                      : 'bg-slate-100 text-slate-600'
                }`}>
                  {document.status.replace('_', ' ')}
                </span>
              </div>

              {document.retention_notice_sent_at && document.scheduled_deletion_at && (
                <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  Retention period has ended. Scheduled for deletion after the grace period on {formatDate(document.scheduled_deletion_at)}.
                </p>
              )}
              {document.retention_deadline && !document.retention_notice_sent_at && (
                <p className="mt-3 text-xs text-slate-500">
                  Retention deadline: {formatDate(document.retention_deadline)}
                  {document.scheduled_deletion_at && ` · Scheduled deletion: ${formatDate(document.scheduled_deletion_at)}`}
                </p>
              )}
              {document.legal_hold && <p className="mt-2 text-xs font-medium text-violet-700">Legal hold active</p>}
              {document.last_storage_error && (
                <p className="mt-2 text-xs text-amber-800">Last storage operation failed ({document.last_storage_error}).</p>
              )}

              <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs font-medium">
                {document.status === 'active' && (
                  <>
                    <button type="button" onClick={() => openPreview(document)} className="text-indigo-700 hover:underline">View</button>
                    <button type="button" onClick={() => download(document)} className="text-indigo-700 hover:underline">Download</button>
                  </>
                )}
                {document.status === 'pending_upload' && (
                  <label className="text-indigo-700">
                    Choose same file to retry
                    <input
                      type="file"
                      accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                      onChange={(event) => setRetryFiles((current) => ({
                        ...current,
                        [document.id]: event.target.files?.[0],
                      }))}
                      className="mt-1 block max-w-full text-xs font-normal text-slate-600"
                    />
                    <button
                      type="button"
                      disabled={!retryFiles[document.id] || retryUpload.isPending}
                      onClick={() => {
                        const file = retryFiles[document.id]
                        if (file) retryUpload.mutate({ documentId: document.id, file })
                      }}
                      className="mt-2 rounded-md bg-indigo-600 px-3 py-1.5 text-white disabled:opacity-50"
                    >
                      Retry upload
                    </button>
                  </label>
                )}
                {(document.status === 'active' || document.status === 'pending_upload') && (
                  <button
                    type="button"
                    disabled={remove.isPending || document.legal_hold}
                    onClick={() => {
                      if (window.confirm(`Permanently delete ${document.original_filename}?`)) remove.mutate(document.id)
                    }}
                    className="text-red-600 hover:underline disabled:opacity-50"
                  >
                    Delete
                  </button>
                )}
                {document.status === 'pending_delete' && ['owner_request', 'property_delete'].includes(document.pending_delete_reason ?? '') && (
                  <button
                    type="button"
                    disabled={remove.isPending}
                    onClick={() => remove.mutate(document.id)}
                    className="text-amber-700 hover:underline disabled:opacity-50"
                  >
                    Retry deletion
                  </button>
                )}
                {document.status === 'pending_delete' && document.pending_delete_reason === 'retention' && (
                  <span className="text-slate-500">Deletion will retry automatically</span>
                )}
                <button
                  type="button"
                  disabled={updateRetention.isPending || document.status === 'pending_delete'}
                  onClick={() => updateRetention.mutate({
                    documentId: document.id,
                    values: { legal_hold: !document.legal_hold },
                  })}
                  className="text-violet-700 hover:underline disabled:opacity-50"
                >
                  {document.legal_hold ? 'Release legal hold' : 'Place legal hold'}
                </button>
              </div>

              {document.status !== 'pending_delete' && (
                <div className="mt-4 flex flex-wrap items-end gap-2 border-t border-slate-100 pt-3">
                  <label className="text-xs text-slate-600">
                    Extend retention until
                    <input
                      type="date"
                      value={extensionValues[document.id] ?? toDateInput(document.retention_extension_until)}
                      onChange={(event) => setExtensionValues((current) => ({
                        ...current,
                        [document.id]: event.target.value,
                      }))}
                      className="mt-1 block rounded-md border border-slate-300 px-2 py-1.5"
                    />
                  </label>
                  <button
                    type="button"
                    disabled={updateRetention.isPending}
                    onClick={() => {
                      const value = extensionValues[document.id]
                      if (!value) {
                        setError('Choose a future retention date.')
                        return
                      }
                      updateRetention.mutate({
                        documentId: document.id,
                        values: { retention_extension_until: new Date(`${value}T23:59:59`).toISOString() },
                      })
                    }}
                    className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 disabled:opacity-50"
                  >
                    Save extension
                  </button>
                  {document.retention_extension_until && (
                    <button
                      type="button"
                      disabled={updateRetention.isPending}
                      onClick={() => updateRetention.mutate({
                        documentId: document.id,
                        values: { retention_extension_until: null },
                      })}
                      className="px-2 py-1.5 text-xs text-slate-500"
                    >
                      Clear
                    </button>
                  )}
                </div>
              )}
            </article>
          ))}
        </div>
      </aside>

      {preview && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/70 p-4" onMouseDown={() => setPreview(null)}>
          <section className="flex h-[90vh] w-full max-w-5xl flex-col rounded-xl bg-white p-3" onMouseDown={(event) => event.stopPropagation()}>
            <div className="flex items-center justify-between gap-3 pb-3">
              <h3 className="truncate text-sm font-semibold">{preview.filename}</h3>
              <button type="button" onClick={() => setPreview(null)} className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm">Close preview</button>
            </div>
            {preview.contentType.startsWith('image/') ? (
              <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-slate-100">
                <img src={preview.url} alt={preview.filename} className="max-h-full max-w-full object-contain" />
              </div>
            ) : (
              <iframe title={preview.filename} src={preview.url} className="min-h-0 flex-1 rounded border border-slate-200" />
            )}
          </section>
        </div>
      )}
    </div>
  )
}

function formatSize(bytes: number) {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`
}

function formatDate(value: string) {
  return new Date(value).toLocaleDateString()
}

function toDateInput(value: string | null) {
  return value ? value.slice(0, 10) : ''
}
