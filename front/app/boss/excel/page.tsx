'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { BiCheckCircle, BiCloudUpload, BiFile, BiLoaderAlt, BiPlay, BiStop, BiTask, BiX } from 'react-icons/bi'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import PageHeader from '@/app/components/PageHeader'
import { API_BASE } from '@/lib/api'
import { createSSEWithBackoff } from '@/lib/sse'

type ExcelRow = {
  rowNumber: number
  sequence?: number | string
  priority?: string
  company?: string
  jobTitle?: string
  location?: string
  experience?: string
  degree?: string
  salary?: string
  match?: string
  risk?: string
  jobUrl?: string
  greeting?: string
  status?: string
  eligible?: boolean
  skipReason?: string
}

type Progress = {
  message: string
  current?: number
  total?: number
  rowNumber?: number
  success?: boolean
}

type JsonRecord = Record<string, unknown>

const asRecord = (value: unknown): JsonRecord => value && typeof value === 'object' ? value as JsonRecord : {}
const optionalText = (value: unknown) => value == null ? undefined : String(value)
const isFileReadError = (error: unknown) => {
  if (!(error instanceof Error)) return false
  return /requested file could not be read|permission problems|notreadableerror|not readable/i.test(error.message)
}
const errorText = (error: unknown, fallback: string, detail?: string) => {
  if (detail === 'file-unreadable' || isFileReadError(error)) {
    return '浏览器没有提供可读取的文件内容。请不要使用 ChatGPT/Codex 的自动化“设置文件”功能，直接在 Chrome 页面中手动点击“选择文件”，通过系统文件选择窗口选中 Excel 后再上传。'
  }
  if (error instanceof TypeError && /fetch/i.test(error.message)) {
    if (detail === 'backend-healthy') {
      return '浏览器阻止了本地文件上传。请在 chrome://extensions 中打开 ChatGPT 扩展详情，开启“Allow access to file URLs”，然后刷新页面再上传。'
    }
    const target = API_BASE || (typeof window !== 'undefined' ? window.location.origin : '当前页面')
    return `无法连接后端服务（${target}）。请先启动 Get Jobs 后端；如果页面与后端不在同一台设备，请把 front/server.config.js 的 API 地址改成后端可达地址。`
  }
  return error instanceof Error ? error.message : fallback
}

const isValidUrl = (value?: string) => Boolean(value && /^https:\/\/www\.zhipin\.com\/job_detail\/[^\s]+/i.test(value.trim()))

function normaliseRow(raw: unknown, index: number): ExcelRow {
  const record = asRecord(raw)
  const rowNumber = Number(record.rowNumber ?? record.sourceRow ?? record.excelRow ?? index + 5)
  const sequenceValue = record.sequence ?? record.serialNumber ?? record.no ?? record.index
  const sequence = typeof sequenceValue === 'number' || typeof sequenceValue === 'string' ? sequenceValue : undefined
  const jobUrl = String(record.jobUrl ?? record.url ?? record.href ?? '').trim()
  const greeting = String(record.greeting ?? record.sayHi ?? record.message ?? '').trim()
  const status = String(record.status ?? '').trim()
  const eligible = record.eligible == null
    ? Boolean((sequence !== undefined && sequence !== '') && isValidUrl(jobUrl) && greeting && status.startsWith('未投递'))
    : Boolean(record.eligible)
  return {
    rowNumber: Number.isFinite(rowNumber) ? rowNumber : index + 5,
    sequence,
    priority: optionalText(record.priority),
    company: optionalText(record.company ?? record.companyName),
    jobTitle: optionalText(record.jobTitle ?? record.jobName ?? record.position),
    location: optionalText(record.location ?? record.area),
    experience: optionalText(record.experience),
    degree: optionalText(record.degree),
    salary: optionalText(record.salary),
    match: optionalText(record.match ?? record.matchPoint),
    risk: optionalText(record.risk),
    jobUrl,
    greeting,
    status,
    eligible,
    skipReason: optionalText(record.skipReason ?? record.reason),
  }
}

function parseProgress(payload: unknown): Progress {
  const record = asRecord(payload)
  const message = String(record.message ?? record.text ?? record.status ?? '投递进度已更新')
  const inferredSuccess = message.startsWith('已投递：') ? true : (message.startsWith('投递失败：') ? false : undefined)
  return {
    message,
    current: record.current == null ? undefined : Number(record.current),
    total: record.total == null ? undefined : Number(record.total),
    rowNumber: record.rowNumber == null ? undefined : Number(record.rowNumber),
    success: record.success == null ? inferredSuccess : Boolean(record.success),
  }
}

export default function ExcelDeliveryPage() {
  const [file, setFile] = useState<{ blob: Blob; name: string; size: number } | null>(null)
  const [rows, setRows] = useState<ExcelRow[]>([])
  const [batchId, setBatchId] = useState<string | null>(null)
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [includeManualRows, setIncludeManualRows] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [readingFile, setReadingFile] = useState(false)
  const [running, setRunning] = useState(false)
  const [loadingStatus, setLoadingStatus] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [progress, setProgress] = useState<Progress | null>(null)
  const [filter, setFilter] = useState<'all' | 'eligible' | 'manual'>('all')
  const fileInputRef = useRef<HTMLInputElement>(null)

  const eligibleRows = useMemo(() => rows.filter((row) => row.eligible), [rows])
  const manualRows = useMemo(() => rows.filter((row) => !row.eligible), [rows])
  const visibleRows = useMemo(() => {
    if (filter === 'eligible') return eligibleRows
    if (filter === 'manual') return manualRows
    return rows
  }, [filter, rows, eligibleRows, manualRows])
  const isSelectable = (row: ExcelRow) => {
    return Boolean(row.jobUrl && isValidUrl(row.jobUrl) && row.greeting && row.status?.startsWith('未投递'))
  }

  const refreshStatus = useCallback(async () => {
    try {
      setLoadingStatus(true)
      const response = await fetch(`${API_BASE}/api/boss/excel/status`)
      if (!response.ok) return
      const data = await response.json()
      setRunning(Boolean(data.running ?? data.isRunning))
      if (data.progress) setProgress(parseProgress(data.progress))
    } catch {
      // 服务未提供状态接口时不影响上传预览。
    } finally {
      setLoadingStatus(false)
    }
  }, [])

  useEffect(() => {
    refreshStatus()
    if (typeof window === 'undefined' || typeof EventSource === 'undefined') return
    const client = createSSEWithBackoff(`${API_BASE}/api/boss/excel/stream`, {
      listeners: [
        {
          name: 'connected',
          handler: () => {},
        },
        {
          name: 'progress',
          handler: (event) => {
            try {
              const next = parseProgress(JSON.parse(event.data))
              setProgress(next)
              if (next.rowNumber != null) {
                setRows((current) => current.map((row) => row.rowNumber === next.rowNumber
                  ? { ...row, status: next.success === true ? '已投递' : (next.success === false ? '投递失败' : row.status) }
                  : row))
              }
              if (next.message.includes('完成') || next.message.includes('结束') || next.message.includes('已停止') || next.message.includes('失败')) setRunning(false)
            } catch {
              // Ignore malformed heartbeat/event payloads.
            }
          },
        },
        {
          name: 'complete',
          handler: () => setRunning(false),
        },
      ],
      onError: () => {},
    })
    return () => client.close()
  }, [refreshStatus])

  const handleFileChange = async (next: File | null) => {
    setError('')
    setNotice('')
    setProgress(null)
    setFile(null)
    setRows([])
    setBatchId(null)
    setIncludeManualRows(false)
    setSelected(new Set())
    if (!next) return
    if (next && !/\.(xlsx|xls)$/i.test(next.name)) {
      setError('请选择 .xlsx 或 .xls 文件。')
      return
    }
    setReadingFile(true)
    try {
      // Read immediately while the native picker’s file reference is fresh.
      const bytes = await next.arrayBuffer()
      const blob = new Blob([bytes], { type: next.type || 'application/octet-stream' })
      setFile({ blob, name: next.name, size: next.size })
    } catch {
      setError(errorText(new Error('requested file could not be read'), '无法读取文件。'))
    } finally {
      setReadingFile(false)
    }
  }

  const uploadWorkbook = async () => {
    if (!file) {
      setError('请先选择 Excel 文件。')
      return
    }
    setUploading(true)
    setError('')
    setNotice('')
    try {
      const form = new FormData()
      form.append('file', file.blob, file.name)
      const response = await fetch(`${API_BASE}/api/boss/excel/upload`, { method: 'POST', body: form })
      const data = asRecord(await response.json().catch(() => ({})))
      if (!response.ok || data.success === false) {
        throw new Error(typeof data.message === 'string' ? data.message : `上传失败（${response.status}）`)
      }
      const parsedRows: unknown[] = Array.isArray(data.rows) ? data.rows : (Array.isArray(data.items) ? data.items : [])
      const nextRows: ExcelRow[] = parsedRows.map((raw: unknown, index: number) => normaliseRow(raw, index))
      setRows(nextRows)
      setBatchId(typeof data.batchId === 'string' ? data.batchId : null)
      setSelected(new Set(nextRows.filter((row) => row.eligible).map((row) => row.rowNumber)))
      setNotice(`已读取 ${nextRows.length} 条岗位，其中 ${nextRows.filter((row) => row.eligible).length} 条满足自动投递条件。`)
    } catch (err: unknown) {
      if (err instanceof TypeError && /fetch/i.test(err.message)) {
        try {
          const health = await fetch(`${API_BASE || (typeof window !== 'undefined' ? window.location.origin : '')}/api/health`, {
            cache: 'no-store',
          })
          if (health.ok) {
            setError(errorText(err, 'Excel 上传失败，请检查后端服务。', 'backend-healthy'))
            return
          }
        } catch {
          // Keep the original backend-unreachable message when health check also fails.
        }
      }
      setError(errorText(err, 'Excel 上传失败，请检查后端服务。'))
    } finally {
      setUploading(false)
    }
  }

  const toggleRow = (row: ExcelRow) => {
    if ((!row.eligible && (!includeManualRows || !isSelectable(row))) || running) return
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(row.rowNumber)) next.delete(row.rowNumber)
      else next.add(row.rowNumber)
      return next
    })
  }

  const selectEligible = () => setSelected(new Set(eligibleRows.map((row) => row.rowNumber)))
  const clearSelection = () => setSelected(new Set())

  const startDelivery = async () => {
    if (selected.size === 0) {
      setError('请至少选择一条可投递岗位。')
      return
    }
    setError('')
    setNotice('')
    try {
      const response = await fetch(`${API_BASE}/api/boss/excel/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ batchId, rowNumbers: Array.from(selected), includeManualRows }),
      })
      const data = asRecord(await response.json().catch(() => ({})))
      if (!response.ok || data.success === false) throw new Error(typeof data.message === 'string' ? data.message : `启动失败（${response.status}）`)
      setRunning(true)
      setProgress({ message: typeof data.message === 'string' ? data.message : 'Excel 投递任务已启动', current: 0, total: selected.size })
      setNotice('任务已启动。浏览器会按表格中的岗位链接逐条打开并发送对应打招呼语。')
    } catch (err: unknown) {
      setError(errorText(err, '启动投递失败，请检查 Boss 登录状态。'))
    }
  }

  const stopDelivery = async () => {
    try {
      const response = await fetch(`${API_BASE}/api/boss/excel/stop`, { method: 'POST' })
      const data = asRecord(await response.json().catch(() => ({})))
      if (!response.ok || data.success === false) throw new Error(typeof data.message === 'string' ? data.message : `停止失败（${response.status}）`)
      setNotice('已发送停止请求，当前页面操作完成后会退出任务。')
    } catch (err: unknown) {
      setError(errorText(err, '停止任务失败。'))
    }
  }

  const progressPercent = progress?.total && progress.total > 0 && progress.current != null
    ? Math.min(100, Math.max(0, Math.round((progress.current / progress.total) * 100)))
    : 0

  return (
    <div className="space-y-6">
      <PageHeader
        icon={<BiTask />}
        title="Excel 岗位代投"
        subtitle="上传 Muse 生成的岗位表，先预览并选择，再按每行链接和打招呼语执行 Boss 投递；图片简历沿用 Boss 页面配置。"
        iconClass="text-teal-600 dark:text-teal-300"
        accentBgClass="bg-teal-500/10 dark:bg-teal-500/20"
      />

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><BiCloudUpload className="text-teal-500" />上传岗位清单</CardTitle>
          <CardDescription>支持 .xlsx / .xls。请用 Chrome 页面里的“选择文件”打开系统文件窗口并手动选中 Excel；自动化工具可能只填入文件名，无法提供可读取的文件内容。上传只解析岗位信息，不会立即发送消息；确认选择后才会启动任务。</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-col gap-3 md:flex-row md:items-end">
            <div className="flex-1 space-y-2">
              <Label htmlFor="excel-file">Excel 文件</Label>
              <Input
                id="excel-file"
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.xls"
                onClick={(event) => {
                  // Reset before opening the chooser so selecting the same file fires change
                  // without invalidating the File object that the upload handler will read.
                  event.currentTarget.value = ''
                }}
                onChange={(event) => { void handleFileChange(event.currentTarget.files?.[0] ?? null) }}
              />
              {readingFile && <p className="text-xs text-muted-foreground">正在读取文件并缓存内容…</p>}
              {file && <p className="flex items-center gap-1 text-xs text-muted-foreground"><BiFile />{file.name} · {(file.size / 1024).toFixed(1)} KB</p>}
            </div>
            <Button onClick={uploadWorkbook} disabled={!file || uploading || readingFile} className="md:min-w-32">
              {uploading ? <><BiLoaderAlt className="animate-spin" />上传中</> : readingFile ? <><BiLoaderAlt className="animate-spin" />读取中</> : <><BiCloudUpload />上传并预览</>}
            </Button>
          </div>
          <div className="rounded-lg border border-amber-300/60 bg-amber-50/80 p-3 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-950/20 dark:text-amber-200">
            <strong>投递边界：</strong>默认仅勾选有直达链接、打招呼语非空、状态以“未投递”开头且序号有效的行。缺链接或标记为“需确认/仅参考”的行会留给你人工处理。
          </div>
          {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
          {notice && <p className="flex items-center gap-1 text-sm text-emerald-600 dark:text-emerald-400"><BiCheckCircle />{notice}</p>}
        </CardContent>
      </Card>

      {rows.length > 0 && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Card className="p-4"><p className="text-xs text-muted-foreground">读取岗位</p><p className="mt-1 text-2xl font-semibold">{rows.length}</p></Card>
            <Card className="p-4"><p className="text-xs text-muted-foreground">可自动投递</p><p className="mt-1 text-2xl font-semibold text-emerald-600">{eligibleRows.length}</p></Card>
            <Card className="p-4"><p className="text-xs text-muted-foreground">需人工确认</p><p className="mt-1 text-2xl font-semibold text-amber-600">{manualRows.length}</p></Card>
            <Card className="p-4"><p className="text-xs text-muted-foreground">本次已选</p><p className="mt-1 text-2xl font-semibold text-teal-600">{selected.size}</p></Card>
          </div>

          <Card>
            <CardHeader className="gap-4 md:flex-row md:items-center md:justify-between">
              <div>
                <CardTitle>投递队列</CardTitle>
                <CardDescription>逐条核对岗位和消息后再开始。任务运行时可随时停止。</CardDescription>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" onClick={selectEligible} disabled={running}><BiCheckCircle />全选可投递</Button>
                <Button variant="ghost" size="sm" onClick={clearSelection} disabled={running}><BiX />清空选择</Button>
                {!running ? <Button size="sm" onClick={startDelivery} disabled={selected.size === 0}><BiPlay />开始投递（{selected.size}）</Button> : <Button variant="destructive" size="sm" onClick={stopDelivery}><BiStop />停止投递</Button>}
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium">显示：</span>
                {([['all', `全部（${rows.length}）`], ['eligible', `可投递（${eligibleRows.length}）`], ['manual', `需确认（${manualRows.length}）`]] as const).map(([value, label]) => (
                  <Button key={value} size="sm" variant={filter === value ? 'default' : 'outline'} onClick={() => setFilter(value)}>{label}</Button>
                ))}
                {loadingStatus && <span className="text-xs text-muted-foreground">正在同步任务状态…</span>}
              </div>

              <label className="flex items-center gap-2 text-sm text-amber-800 dark:text-amber-200">
                <input type="checkbox" checked={includeManualRows} disabled={running} onChange={(event) => {
                  const enabled = event.target.checked
                  setIncludeManualRows(enabled)
                  if (!enabled) setSelected((current) => new Set(Array.from(current).filter((rowNumber) => rows.find((row) => row.rowNumber === rowNumber)?.eligible)))
                }} className="h-4 w-4 accent-amber-600" />
                <span>允许选择“需人工确认”行（请先自行核对经验、学历和 JD）</span>
              </label>

              {progress && (
                <div className="rounded-xl border border-teal-300/50 bg-teal-50/70 p-4 dark:border-teal-500/30 dark:bg-teal-950/20">
                  <div className="flex items-center justify-between gap-3 text-sm"><span>{progress.message}</span><span className="text-muted-foreground">{progress.current ?? 0}/{progress.total ?? selected.size}</span></div>
                  <div className="mt-2 h-2 overflow-hidden rounded-full bg-teal-100 dark:bg-teal-950"><div className="h-full rounded-full bg-teal-500 transition-all" style={{ width: `${progressPercent}%` }} /></div>
                </div>
              )}

              <div className="overflow-x-auto rounded-xl border">
                <table className="w-full min-w-[1120px] text-left text-sm">
                  <thead className="bg-muted/60 text-xs uppercase text-muted-foreground">
                    <tr>
                      <th className="w-12 px-3 py-3">选</th><th className="px-3 py-3">优先级</th><th className="px-3 py-3">公司 / 岗位</th><th className="px-3 py-3">地区 / 薪资</th><th className="px-3 py-3">匹配点</th><th className="px-3 py-3">打招呼语</th><th className="px-3 py-3">状态</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {visibleRows.map((row) => {
                      const checked = selected.has(row.rowNumber)
                      return (
                        <tr key={row.rowNumber} className={checked ? 'bg-teal-500/5' : undefined}>
                          <td className="px-3 py-3 align-top"><input type="checkbox" checked={checked} disabled={(!row.eligible && (!includeManualRows || !isSelectable(row))) || running} onChange={() => toggleRow(row)} aria-label={`选择第 ${row.sequence ?? row.rowNumber} 条岗位`} className="h-4 w-4 accent-teal-600" /></td>
                          <td className="px-3 py-3 align-top"><span className="font-medium">{row.priority || '—'}</span><div className="text-xs text-muted-foreground">#{row.sequence ?? row.rowNumber}</div></td>
                          <td className="max-w-[260px] px-3 py-3 align-top"><div className="font-medium">{row.company || '—'}</div><div className="text-xs text-muted-foreground">{row.jobTitle || '—'}</div>{row.jobUrl && isValidUrl(row.jobUrl) && <a href={row.jobUrl} target="_blank" rel="noreferrer" className="mt-1 inline-block text-xs text-teal-600 hover:underline">打开岗位链接 ↗</a>}</td>
                          <td className="px-3 py-3 align-top"><div>{row.location || '—'}</div><div className="text-xs text-muted-foreground">{row.salary || '—'}</div></td>
                          <td className="max-w-[220px] px-3 py-3 align-top"><div className="line-clamp-3 text-xs">{row.match || '—'}</div>{row.risk && <div className="mt-1 line-clamp-2 text-xs text-amber-700 dark:text-amber-300">风险：{row.risk}</div>}</td>
                          <td className="max-w-[330px] px-3 py-3 align-top"><p className="line-clamp-3 text-xs leading-5">{row.greeting || '—'}</p></td>
                          <td className="px-3 py-3 align-top"><span className={`inline-flex rounded-full px-2 py-1 text-xs ${row.eligible ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300' : 'bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300'}`}>{row.status || (row.eligible ? '可投递' : '需人工确认')}</span>{row.skipReason && <p className="mt-1 max-w-[170px] text-xs text-muted-foreground">{row.skipReason}</p>}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  )
}
