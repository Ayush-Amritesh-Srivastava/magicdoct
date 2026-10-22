import { StrictMode } from 'react'
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import ReportPage from './ReportPage'

const mockFetchReport = vi.fn()
const mockGenerateReport = vi.fn()
const mockGetPdfSignedUrl = vi.fn()

vi.mock('@/features/report/reportApi', () => ({
  fetchReport: (...args: unknown[]) => mockFetchReport(...args),
  generateReport: (...args: unknown[]) => mockGenerateReport(...args),
  getPdfSignedUrl: (...args: unknown[]) => mockGetPdfSignedUrl(...args),
}))

const futureIso = () => new Date(Date.now() + 60 * 60 * 1000).toISOString()

function makeReport(over: Record<string, unknown> = {}) {
  return {
    summary: 'You reported a dry cough and mild fever for two days.',
    reportedSymptoms: ['Dry cough', 'Mild fever'],
    timeline: 'Started two days ago.',
    relevantAnswers: [{ question: 'How long?', answer: 'Two days' }],
    possibleExplanations: [
      {
        explanation: 'Viral upper respiratory infection',
        whyConsidered: 'Dry cough with low-grade fever',
        uncertainty: 'Not confirmed without examination',
      },
    ],
    missingInformation: ['Whether you have shortness of breath'],
    associatedSymptoms: [],
    safetyUrgency: { level: 'routine', statement: 'Monitor your symptoms.' },
    nextSteps: ['Rest and stay hydrated'],
    questionsForClinician: ['Should I get tested?'],
    limitations: 'This is informational guidance, not a diagnosis.',
    ...over,
  }
}

function renderReport(id = 'c-1') {
  return render(
    <MemoryRouter initialEntries={[`/report/${id}`]}>
      <Routes>
        <Route path="/report/:id" element={<ReportPage />} />
      </Routes>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  mockFetchReport.mockResolvedValue({
    reportId: 'r-1',
    conversationId: 'c-1',
    createdAt: new Date().toISOString(),
    expiresAt: futureIso(),
    report: makeReport(),
  })
})

describe('ReportPage', () => {
  it('loads an existing report and renders the summary', async () => {
    renderReport()
    await waitFor(() =>
      expect(screen.getByText(/dry cough and mild fever/i)).toBeInTheDocument(),
    )
    expect(mockFetchReport).toHaveBeenCalledWith('c-1')
  })

  it('generates a report when none exists yet (404 → generate)', async () => {
    const { ApiError } = await import('@/lib/api')
    mockFetchReport.mockRejectedValue(new ApiError(404, 'not_found', 'No report'))
    mockGenerateReport.mockResolvedValue({
      reportId: 'r-1',
      expiresAt: futureIso(),
      report: makeReport(),
    })

    renderReport()
    await waitFor(() => expect(mockGenerateReport).toHaveBeenCalledWith('c-1'))
    await waitFor(() => expect(screen.getByText(/dry cough and mild fever/i)).toBeInTheDocument())
  })

  it('fires only one generate call under React StrictMode double-mount', async () => {
    const { ApiError } = await import('@/lib/api')
    mockFetchReport.mockRejectedValue(new ApiError(404, 'not_found', 'No report'))
    // A slow generate so the double-invoked effect would otherwise race into it.
    mockGenerateReport.mockImplementation(
      () => new Promise((resolve) => setTimeout(() => resolve({
        reportId: 'r-1',
        expiresAt: futureIso(),
        report: makeReport(),
      }), 50)),
    )

    // StrictMode mounts, cleans up, and remounts — double-invoking the effect
    // on the SAME instance (shared loadingRef). Only the first may generate.
    render(
      <StrictMode>
        <MemoryRouter initialEntries={['/report/c-1']}>
          <Routes>
            <Route path="/report/:id" element={<ReportPage />} />
          </Routes>
        </MemoryRouter>
      </StrictMode>,
    )
    await waitFor(() => expect(screen.getByText(/dry cough and mild fever/i)).toBeInTheDocument())
    expect(mockGenerateReport).toHaveBeenCalledTimes(1)
  })

  it('surfaces the safety guidance prominently', async () => {
    renderReport()
    await waitFor(() =>
      expect(screen.getByText('Monitor your symptoms.')).toBeInTheDocument(),
    )
  })

  it('renders section headings for populated sections', async () => {
    renderReport()
    await waitFor(() => expect(screen.getByText('Summary')).toBeInTheDocument())
    expect(screen.getByText('Reported symptoms')).toBeInTheDocument()
    expect(screen.getByText('Nearby care options')).toBeInTheDocument()
    expect(screen.getByText('Possible explanations')).toBeInTheDocument()
    expect(screen.getByText('Next steps')).toBeInTheDocument()
    expect(screen.getByText('Limitations')).toBeInTheDocument()
  })

  it('omits sections that have no data', async () => {
    mockFetchReport.mockResolvedValue({
      reportId: 'r-1',
      conversationId: 'c-1',
      createdAt: new Date().toISOString(),
      expiresAt: futureIso(),
      report: makeReport({ reportedSymptoms: [], possibleExplanations: [] }),
    })

    renderReport()
    await waitFor(() => expect(screen.getByText('Summary')).toBeInTheDocument())
    expect(screen.queryByText('Reported symptoms')).not.toBeInTheDocument()
    expect(screen.queryByText('Possible explanations')).not.toBeInTheDocument()
  })

  it('shows an expired state when the server reports 410', async () => {
    const { ApiError } = await import('@/lib/api')
    mockFetchReport.mockRejectedValue(new ApiError(410, 'report_expired', 'Expired'))

    renderReport()
    await waitFor(() =>
      expect(screen.getByText(/no longer available/i)).toBeInTheDocument(),
    )
  })

  it('shows a retryable error when loading fails for a non-expiry reason', async () => {
    mockFetchReport.mockRejectedValue(new Error('boom'))

    renderReport()
    await waitFor(() =>
      expect(screen.getByText(/could not load this report/i)).toBeInTheDocument(),
    )
    expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument()
  })

  it('requests a signed PDF URL and opens it on download', async () => {
    const user = userEvent.setup()
    const open = vi.fn()
    vi.stubGlobal('open', open)
    mockGetPdfSignedUrl.mockResolvedValue({ url: 'https://x/pdf', expiresInSec: 300 })

    renderReport()
    await waitFor(() => expect(screen.getByText('Summary')).toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: /download pdf/i }))

    await waitFor(() => expect(mockGetPdfSignedUrl).toHaveBeenCalledWith('c-1'))
    expect(open).toHaveBeenCalledWith('https://x/pdf', '_blank', 'noopener,noreferrer')
    vi.unstubAllGlobals()
  })

  it('shows a download error when the signed URL request fails', async () => {
    const user = userEvent.setup()
    mockGetPdfSignedUrl.mockRejectedValue(new Error('storage down'))

    renderReport()
    await waitFor(() => expect(screen.getByText('Summary')).toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: /download pdf/i }))

    await waitFor(() =>
      expect(screen.getByText(/something went wrong/i)).toBeInTheDocument(),
    )
  })
})
