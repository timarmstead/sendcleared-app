'use client'

import { useEffect, useState } from 'react'
import { useRouter, useParams } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import DashboardHeader from '@/components/DashboardHeader'

type Campaign = {
  id: string
  subject: string
  from_address: string
  received_at: string
}

type ClientData = {
  id: string
  name: string
  inbox_address: string
}

type ApprovalStatus = {
  status: string
  approver_name: string | null
  approved_at: string | null
  responded_at: string | null
  changes_requested: string | null
}

type ArchivedCampaign = {
  id: string
  subject: string
  received_at: string
  archived_at: string
}

function formatWhen(iso: string | null | undefined) {
  if (!iso) return null
  return new Date(iso).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export default function ClientDetail() {
  const [client, setClient] = useState<ClientData | null>(null)
  const [campaigns, setCampaigns] = useState<Campaign[]>([])
  const [approvalMap, setApprovalMap] = useState<Record<string, ApprovalStatus>>({})
  const [loading, setLoading] = useState(true)
  const [copied, setCopied] = useState(false)
  const [confirmArchiveId, setConfirmArchiveId] = useState<string | null>(null)
  const [archivingId, setArchivingId] = useState<string | null>(null)
  const [archiveError, setArchiveError] = useState<string | null>(null)
  // Campaigns that have EVER had an approval decision (approved or changes
  // requested), even if a newer pending link has since been generated.
  const [decidedIds, setDecidedIds] = useState<Set<string>>(new Set())
  const [archivedCampaigns, setArchivedCampaigns] = useState<ArchivedCampaign[]>([])
  const [showArchived, setShowArchived] = useState(false)
  const [restoringId, setRestoringId] = useState<string | null>(null)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const router = useRouter()
  const params = useParams()
  const clientId = params.id as string

  useEffect(() => {
    loadData()
  }, [clientId])

  async function loadData() {
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      router.push('/login')
      return
    }

    // The three independent queries run in parallel. The campaigns queries
    // select only the columns this page shows — never html_body / raw_email,
    // which are large and only needed on the report page.
    const [clientRes, campaignRes, archivedRes] = await Promise.all([
      supabase
        .from('clients')
        .select('*')
        .eq('id', clientId)
        .single(),
      // archived_at IS NULL — archived test sends are hidden from this list
      // but never deleted, so they can be restored later if needed.
      supabase
        .from('campaigns')
        .select('id, subject, from_address, received_at')
        .eq('client_id', clientId)
        .is('archived_at', null)
        .order('received_at', { ascending: false }),
      supabase
        .from('campaigns')
        .select('id, subject, received_at, archived_at')
        .eq('client_id', clientId)
        .not('archived_at', 'is', null)
        .order('archived_at', { ascending: false }),
    ])

    const clientData = clientRes.data
    const campaignData = campaignRes.data

    if (clientData) setClient(clientData)

    if (campaignData) {
      setCampaigns(campaignData)

      const campaignIds = campaignData.map(c => c.id)
      if (campaignIds.length > 0) {
        const { data: approvalsData } = await supabase
          .from('approvals')
          .select('campaign_id, status, approver_name, approved_at, responded_at, changes_requested, created_at')
          .in('campaign_id', campaignIds)
          .order('created_at', { ascending: false })

        if (approvalsData) {
          const map: Record<string, ApprovalStatus> = {}
          const decided = new Set<string>()
          for (const a of approvalsData) {
            if (a.status !== 'pending') decided.add(a.campaign_id)
            // Keep only the most recent approval per campaign (results already sorted desc)
            if (!map[a.campaign_id]) {
              map[a.campaign_id] = {
                status: a.status,
                approver_name: a.approver_name,
                approved_at: a.approved_at,
                responded_at: a.responded_at,
                changes_requested: a.changes_requested,
              }
            }
          }
          setApprovalMap(map)
          setDecidedIds(decided)
        }
      }
    }

    // Archived tests — hidden from the main list, but can be restored or
    // (if they never had an approval decision) permanently deleted.
    setArchivedCampaigns((archivedRes.data as ArchivedCampaign[]) || [])

    setLoading(false)
  }

  function copyAddress() {
    if (client) {
      navigator.clipboard.writeText(client.inbox_address)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    }
  }

  function getStatusBadge(campaignId: string) {
    const approval = approvalMap[campaignId]
    if (!approval) return null

    if (approval.status === 'approved') {
      const when = formatWhen(approval.approved_at || approval.responded_at)
      return {
        label: `✓ Approved${approval.approver_name ? ` by ${approval.approver_name}` : ''}${when ? ` · ${when}` : ''}`,
        background: '#eaf3de',
        color: '#27500a',
      }
    }
    if (approval.status === 'changes_requested') {
      const when = formatWhen(approval.responded_at)
      return {
        label: `↩ Changes requested${approval.approver_name ? ` by ${approval.approver_name}` : ''}${when ? ` · ${when}` : ''}`,
        background: '#faeeda',
        color: '#5c3308',
      }
    }
    return {
      label: 'Pending approval',
      background: '#e3eff9',
      color: '#0c3d6e',
    }
  }

  // A test send can only be archived if it has never had a real approval
  // decision made on it (approved or changes requested). Those two statuses
  // ARE the audit record this tool exists to produce, so they're protected —
  // no approval at all, or a still-"pending" one, is safe to tidy away.
  // Checks the FULL history, not just the latest link: a test that had changes
  // requested and then got a fresh pending link still has a decision on record.
  function canArchive(campaignId: string) {
    return !decidedIds.has(campaignId)
  }

  async function handleArchive(campaignId: string) {
    if (!canArchive(campaignId)) {
      setArchiveError("This test can't be archived — it already has an approval record.")
      setConfirmArchiveId(null)
      return
    }

    setArchivingId(campaignId)
    setArchiveError(null)

    const { error } = await supabase
      .from('campaigns')
      .update({ archived_at: new Date().toISOString() })
      .eq('id', campaignId)

    if (error) {
      setArchiveError('Something went wrong archiving this test — please try again.')
      setArchivingId(null)
      return
    }

    setCampaigns(prev => prev.filter(c => c.id !== campaignId))
    setConfirmArchiveId(null)
    setArchivingId(null)
  }

  async function handleRestore(campaignId: string) {
    setRestoringId(campaignId)
    setArchiveError(null)

    const { error } = await supabase
      .from('campaigns')
      .update({ archived_at: null })
      .eq('id', campaignId)

    if (error) {
      setArchiveError('Something went wrong restoring this test — please try again.')
      setRestoringId(null)
      return
    }

    await loadData()
    setRestoringId(null)
  }

  async function handleDelete(campaignId: string) {
    setDeletingId(campaignId)
    setArchiveError(null)

    try {
      const res = await fetch(`/api/campaigns/${campaignId}`, { method: 'DELETE' })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Something went wrong deleting this test.')

      setArchivedCampaigns(prev => prev.filter(c => c.id !== campaignId))
      setConfirmDeleteId(null)
    } catch (err: any) {
      setArchiveError(err.message)
      setConfirmDeleteId(null)
    } finally {
      setDeletingId(null)
    }
  }

  // If the last archived test is restored or deleted, fall back to the main list
  const viewingArchived = showArchived && archivedCampaigns.length > 0

  const tabStyle = (active: boolean): React.CSSProperties => ({
    padding: '7px 16px',
    fontSize: '13px',
    fontWeight: 600,
    borderRadius: '20px',
    border: '1px solid rgba(0,0,0,0.14)',
    background: active ? '#0f1117' : '#fff',
    color: active ? '#fff' : '#5a5a56',
    cursor: 'pointer',
    whiteSpace: 'nowrap',
  })

  if (loading) {
    return <div style={{ padding: '3rem', fontFamily: '-apple-system, sans-serif' }}>Loading...</div>
  }

  if (!client) {
    return <div style={{ padding: '3rem', fontFamily: '-apple-system, sans-serif' }}>Client not found</div>
  }

  return (
    <div style={{ minHeight: '100vh', background: '#f7f7f5', fontFamily: '-apple-system, sans-serif', color: '#0f1117' }}>
      <DashboardHeader showBack />

      <div style={{ maxWidth: '800px', margin: '0 auto', padding: '2.5rem 2rem' }}>
        <h1 style={{ fontSize: '1.75rem', fontWeight: 800, color: '#134e8e', marginBottom: '.5rem' }}>
          {client.name}
        </h1>

        <div
          onClick={copyAddress}
          style={{
            background: '#fff',
            border: '1px solid rgba(0,0,0,0.09)',
            borderRadius: '10px',
            padding: '1rem 1.25rem',
            marginBottom: '2rem',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
          }}
        >
          <div>
            <p style={{ fontSize: '11px', color: '#9a9891', textTransform: 'uppercase', letterSpacing: '.05em', marginBottom: '4px' }}>
              Test inbox address — click to copy
            </p>
            <p style={{ fontSize: '14px', color: '#f26600', fontFamily: 'monospace' }}>
              {client.inbox_address}
            </p>
          </div>

          <div style={{ flexShrink: 0, display: 'flex', alignItems: 'center', gap: '6px' }}>
            {copied && (
              <span style={{ fontSize: '12px', color: '#27500a', fontWeight: 600 }}>
                Copied!
              </span>
            )}
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke={copied ? '#27500a' : '#9a9891'}
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <rect x="9" y="9" width="13" height="13" rx="2" />
              <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
            </svg>
          </div>
        </div>

        {archivedCampaigns.length > 0 ? (
          <div style={{ display: 'flex', gap: '8px', marginBottom: '1rem', flexWrap: 'wrap' }}>
            <button onClick={() => setShowArchived(false)} style={tabStyle(!viewingArchived)}>
              Test sends ({campaigns.length})
            </button>
            <button onClick={() => setShowArchived(true)} style={tabStyle(viewingArchived)}>
              Archived ({archivedCampaigns.length})
            </button>
          </div>
        ) : (
          <h2 style={{ fontSize: '1.1rem', fontWeight: 600, color: '#0f1117', marginBottom: '1rem' }}>
            Test sends ({campaigns.length})
          </h2>
        )}

        {archiveError && (
          <div style={{
            background: '#fcebeb', border: '1px solid #d94040', borderRadius: '8px',
            padding: '10px 14px', marginBottom: '12px', fontSize: '13px', color: '#791f1f',
          }}>
            {archiveError}
          </div>
        )}

        {viewingArchived ? null : campaigns.length === 0 ? (
          <div style={{
            background: '#fff',
            padding: '2.5rem',
            borderRadius: '12px',
            border: '1px solid rgba(0,0,0,0.09)',
            textAlign: 'center',
          }}>
            <p style={{ color: '#9a9891', fontSize: '14px', marginBottom: '.5rem' }}>
              No test emails received yet.
            </p>
            <p style={{ color: '#9a9891', fontSize: '13px' }}>
              Add the address above to your ESP's test send list, then send a test email to see it appear here.
            </p>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {campaigns.map((campaign) => {
              const badge = getStatusBadge(campaign.id)
              const approval = approvalMap[campaign.id]
              const archivable = canArchive(campaign.id)
              const isConfirming = confirmArchiveId === campaign.id
              const isArchiving = archivingId === campaign.id

              return (
                <div
                  key={campaign.id}
                  style={{
                    background: '#fff',
                    padding: '1rem 1.25rem',
                    borderRadius: '10px',
                    border: '1px solid rgba(0,0,0,0.09)',
                  }}
                >
                  <div style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '12px',
                  }}>
                    <div>
                      <p style={{ fontSize: '14px', fontWeight: 600, color: '#0f1117', marginBottom: '2px' }}>
                        {campaign.subject || '(no subject)'}
                      </p>
                      <p style={{ fontSize: '12px', color: '#9a9891' }}>
                        {new Date(campaign.received_at).toLocaleString()}
                      </p>
                      {badge && (
                        <span style={{
                          display: 'inline-block',
                          marginTop: '6px',
                          fontSize: '11px',
                          fontWeight: 600,
                          padding: '2px 9px',
                          borderRadius: '20px',
                          background: badge.background,
                          color: badge.color,
                        }}>
                          {badge.label}
                        </span>
                      )}
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
                      <button
                        onClick={() => router.push(`/dashboard/report/${campaign.id}`)}
                        style={{
                          background: '#134e8e',
                          color: '#fff',
                          border: 'none',
                          padding: '8px 16px',
                          borderRadius: '8px',
                          fontSize: '12px',
                          fontWeight: 600,
                          cursor: 'pointer',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        View report
                      </button>

                      <button
                        onClick={() => setConfirmArchiveId(campaign.id)}
                        disabled={!archivable}
                        title={archivable ? undefined : "Can't archive — this test has an approval record"}
                        style={{
                          background: '#fff',
                          color: archivable ? '#5a5a56' : '#c9c7c1',
                          border: '1px solid rgba(0,0,0,0.14)',
                          padding: '8px 16px',
                          borderRadius: '8px',
                          fontSize: '12px',
                          fontWeight: 600,
                          cursor: archivable ? 'pointer' : 'not-allowed',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        Archive test
                      </button>
                    </div>
                  </div>

                  {approval?.status === 'changes_requested' && approval.changes_requested && (
                    <p style={{
                      fontSize: '12px',
                      color: '#5c3308',
                      marginTop: '8px',
                      background: '#faeeda',
                      borderRadius: '6px',
                      padding: '8px 10px',
                    }}>
                      "{approval.changes_requested}"
                      {approval.approver_name ? ` — ${approval.approver_name}` : ''}
                    </p>
                  )}

                  {isConfirming && (
                    <div style={{
                      display: 'flex', alignItems: 'center', gap: '10px', marginTop: '10px',
                      background: '#f7f7f5', borderRadius: '8px', padding: '10px 12px',
                    }}>
                      <span style={{ fontSize: '13px', color: '#0f1117', flex: 1 }}>
                        Archive this test send? It'll be hidden from this list but can be recovered.
                      </span>
                      <button
                        onClick={() => handleArchive(campaign.id)}
                        disabled={isArchiving}
                        style={{
                          background: '#d94040', color: '#fff', border: 'none',
                          padding: '7px 14px', borderRadius: '6px', fontSize: '12px', fontWeight: 600,
                          cursor: isArchiving ? 'default' : 'pointer', whiteSpace: 'nowrap',
                        }}
                      >
                        {isArchiving ? 'Archiving…' : 'Yes, archive'}
                      </button>
                      <button
                        onClick={() => setConfirmArchiveId(null)}
                        disabled={isArchiving}
                        style={{
                          background: '#fff', color: '#5a5a56', border: '1px solid rgba(0,0,0,0.14)',
                          padding: '7px 14px', borderRadius: '6px', fontSize: '12px', fontWeight: 600,
                          cursor: isArchiving ? 'default' : 'pointer', whiteSpace: 'nowrap',
                        }}
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}

        {viewingArchived && (
          <div>
            <p style={{ fontSize: '12px', color: '#9a9891', marginBottom: '10px' }}>
              Archived tests are hidden from your main list. Restore one to bring it back, or delete it permanently if it never had an approval decision.
            </p>
            {viewingArchived && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {archivedCampaigns.map((c) => {
                  const isRestoring = restoringId === c.id
                  const isConfirmingDelete = confirmDeleteId === c.id
                  const isDeleting = deletingId === c.id
                  const deletable = !decidedIds.has(c.id)

                  return (
                    <div
                      key={c.id}
                      style={{
                        background: '#fff',
                        padding: '1rem 1.25rem',
                        borderRadius: '10px',
                        border: '1px solid rgba(0,0,0,0.09)',
                        opacity: 0.9,
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
                        <div>
                          <p style={{ fontSize: '14px', fontWeight: 600, color: '#0f1117', marginBottom: '2px' }}>
                            {c.subject || '(no subject)'}
                          </p>
                          <p style={{ fontSize: '12px', color: '#9a9891' }}>
                            Received {formatWhen(c.received_at)} · Archived {formatWhen(c.archived_at)}
                          </p>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
                          <button
                            onClick={() => handleRestore(c.id)}
                            disabled={isRestoring || isDeleting}
                            style={{
                              background: '#134e8e',
                              color: '#fff',
                              border: 'none',
                              padding: '8px 16px',
                              borderRadius: '8px',
                              fontSize: '12px',
                              fontWeight: 600,
                              cursor: isRestoring ? 'default' : 'pointer',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {isRestoring ? 'Restoring…' : 'Restore'}
                          </button>
                          {deletable && (
                            <button
                              onClick={() => setConfirmDeleteId(c.id)}
                              disabled={isRestoring || isDeleting}
                              style={{
                                background: '#fff',
                                color: '#791f1f',
                                border: '1px solid rgba(0,0,0,0.14)',
                                padding: '8px 16px',
                                borderRadius: '8px',
                                fontSize: '12px',
                                fontWeight: 600,
                                cursor: 'pointer',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              Delete
                            </button>
                          )}
                        </div>
                      </div>

                      {isConfirmingDelete && (
                        <div style={{
                          display: 'flex', alignItems: 'center', gap: '10px', marginTop: '10px',
                          background: '#fcebeb', borderRadius: '8px', padding: '10px 12px',
                        }}>
                          <span style={{ fontSize: '13px', color: '#791f1f', flex: 1 }}>
                            Permanently delete this test and its QA report? This can't be undone.
                          </span>
                          <button
                            onClick={() => handleDelete(c.id)}
                            disabled={isDeleting}
                            style={{
                              background: '#d94040', color: '#fff', border: 'none',
                              padding: '7px 14px', borderRadius: '6px', fontSize: '12px', fontWeight: 600,
                              cursor: isDeleting ? 'default' : 'pointer', whiteSpace: 'nowrap',
                            }}
                          >
                            {isDeleting ? 'Deleting…' : 'Yes, delete'}
                          </button>
                          <button
                            onClick={() => setConfirmDeleteId(null)}
                            disabled={isDeleting}
                            style={{
                              background: '#fff', color: '#5a5a56', border: '1px solid rgba(0,0,0,0.14)',
                              padding: '7px 14px', borderRadius: '6px', fontSize: '12px', fontWeight: 600,
                              cursor: isDeleting ? 'default' : 'pointer', whiteSpace: 'nowrap',
                            }}
                          >
                            Cancel
                          </button>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}