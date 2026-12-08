import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Building2, FolderOpen } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { api } from '../api/client'
import { useAuth } from '../context/AuthContext'
import { hasLocalDocumentFolder, selectLocalDocumentFolder } from '../services/localDocuments'
import type { Property } from '../types'

export function DashboardPage() {
  const navigate = useNavigate()
  const { user } = useAuth()
  const ownerId = user?.id ?? ''
  const [documentFolderReady, setDocumentFolderReady] = useState(false)
  const [documentFolderMessage, setDocumentFolderMessage] = useState('')
  const [documentFolderError, setDocumentFolderError] = useState('')
  const { data = [], isLoading } = useQuery({
    queryKey: ['properties'],
    queryFn: () => api<Property[]>('/properties'),
  })

  useEffect(() => {
    if (!ownerId) return
    hasLocalDocumentFolder(ownerId).then(setDocumentFolderReady).catch(() => setDocumentFolderReady(false))
  }, [ownerId])

  const handleChooseDocumentFolder = async () => {
    setDocumentFolderError('')
    setDocumentFolderMessage('')
    try {
      await selectLocalDocumentFolder(ownerId)
      setDocumentFolderReady(true)
      setDocumentFolderMessage('Local document folder connected.')
    } catch (err) {
      setDocumentFolderError(err instanceof Error ? err.message : 'Unable to select the local document folder')
    }
  }

  return (
    <div>
      <h1 className="text-2xl font-semibold">Dashboard</h1>
      <p className="mt-1 text-sm text-slate-500">Global overview of all your properties.</p>
      {documentFolderMessage && (
        <div role="status" className="mt-4 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700">
          {documentFolderMessage}
        </div>
      )}
      {documentFolderError && (
        <div role="alert" className="mt-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
          {documentFolderError}
        </div>
      )}
      {isLoading ? (
        <div className="mt-6 text-sm text-slate-500">Loading properties...</div>
      ) : (
        <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2">
          <button
            type="button"
            onClick={() => navigate('/properties')}
            className="flex h-full w-full cursor-pointer flex-col justify-between rounded-xl border border-slate-200 bg-white p-6 text-left transition hover:border-indigo-200 hover:shadow-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2"
          >
            <div className="flex w-full items-center justify-between">
              <span className="text-sm font-medium text-slate-500">Total properties</span>
              <Building2 className="h-5 w-5 text-indigo-600" />
            </div>
            <div className="mt-4">
              <p className="text-3xl font-semibold text-slate-900">{data.length}</p>
              <p className="mt-1 text-xs text-slate-500">View and manage all your properties.</p>
            </div>
          </button>
          <button
            type="button"
            onClick={handleChooseDocumentFolder}
            disabled={!ownerId}
            className="flex h-full w-full cursor-pointer flex-col justify-between rounded-xl border border-slate-200 bg-white p-6 text-left transition hover:border-indigo-200 hover:shadow-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <div className="flex w-full items-center justify-between">
              <span className="text-sm font-medium text-slate-500">
                {documentFolderReady ? 'Change document folder' : 'Select document folder'}
              </span>
              <FolderOpen className="h-5 w-5 text-indigo-600" />
            </div>
            <div className="mt-4">
              <p className="text-2xl font-semibold text-slate-900">
                {documentFolderReady ? 'Connected' : 'Not connected'}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {documentFolderReady
                  ? 'Click to change or reconnect your local folder.'
                  : 'Choose a local folder for occupant documents.'}
              </p>
            </div>
          </button>
        </div>
      )}
    </div>
  )
}
