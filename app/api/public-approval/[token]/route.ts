import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { canWhiteLabel } from '@/lib/plans'

// Agency / Studio teams can replace SendCleared branding on the approval page.
// Returns null (so the page falls back to SendCleared branding) for any other plan,
// for teams with nothing set, or if anything goes wrong looking it up.
async function getBrand(clientId: string | null) {
  if (!clientId) return null
  try {
    const { data: client } = await supabaseAdmin
      .from('clients')
      .select('team_id')
      .eq('id', clientId)
      .maybeSingle()
    if (!client?.team_id) return null

    const { data: subscription } = await supabaseAdmin
      .from('subscriptions')
      .select('plan, status')
      .eq('team_id', client.team_id)
      .maybeSingle()

    const plan = subscription?.status === 'active' ? subscription.plan : 'free'
    if (!canWhiteLabel(plan)) return null

    const { data: team } = await supabaseAdmin
      .from('teams')
      .select('brand_name, brand_logo_url')
      .eq('id', client.team_id)
      .maybeSingle()

    if (!team || (!team.brand_name && !team.brand_logo_url)) return null
    return { name: team.brand_name as string | null, logo_url: team.brand_logo_url as string | null }
  } catch (err) {
    console.error('Brand lookup failed:', err)
    return null
  }
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  const { token } = await params

  const { data: approval, error: approvalError } = await supabaseAdmin
    .from('approvals')
    .select('*')
    .eq('token', token)
    .maybeSingle()

  if (approvalError || !approval) {
    return NextResponse.json({ error: 'Link not found' }, { status: 404 })
  }

  const isExpired = new Date(approval.expires_at) < new Date()

  const { data: campaign } = await supabaseAdmin
    .from('campaigns')
    .select('id, client_id, subject, from_address, preheader, html_body, received_at')
    .eq('id', approval.campaign_id)
    .single()

  const { data: report } = await supabaseAdmin
    .from('reports')
    .select('score, summary, sections')
    .eq('campaign_id', approval.campaign_id)
    .single()

  const brand = await getBrand(campaign?.client_id ?? null)

  // client_id is only needed for the brand lookup, so don't send it to the browser
  const { client_id: _clientId, ...campaignPublic } = campaign ?? ({} as any)

  return NextResponse.json({
    approval: {
      status: approval.status,
      approver_name: approval.approver_name,
      approved_at: approval.approved_at,
      changes_requested: approval.changes_requested,
      expires_at: approval.expires_at,
      is_expired: isExpired,
    },
    campaign: campaign ? campaignPublic : campaign,
    report,
    brand,
  })
}
