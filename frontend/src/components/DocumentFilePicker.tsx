import type { ChangeEvent } from 'react'

type DocumentFilePickerProps = {
  files: File[]
  onChange: (files: File[]) => void
}

export function DocumentFilePicker({ files, onChange }: DocumentFilePickerProps) {
  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    onChange(Array.from(event.target.files ?? []))
    // Allow selecting the same file again after removing it from the form.
    event.target.value = ''
  }

  return (
    <div className="rounded-lg border border-slate-200 p-3">
      <label className="block text-sm font-medium">Identity documents (optional)
        <input
          type="file"
          multiple
          accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
          onChange={handleChange}
          className="mt-2 block w-full text-sm text-slate-600 file:mr-3 file:rounded-md file:border-0 file:bg-indigo-50 file:px-3 file:py-2 file:text-sm file:font-medium file:text-indigo-700"
        />
      </label>
      <p className="mt-1 text-xs text-slate-500">PDF, JPG or PNG · Maximum 5 MB per file. You can select multiple files.</p>
      {files.length > 0 && (
        <ul className="mt-2 space-y-1 text-xs text-slate-600">
          {files.map((file, index) => (
            <li key={`${file.name}-${file.size}-${index}`} className="flex items-center justify-between gap-2">
              <span className="truncate">{file.name}</span>
              <button type="button" onClick={() => onChange(files.filter((_, fileIndex) => fileIndex !== index))} className="shrink-0 text-red-600">Remove</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
