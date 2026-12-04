import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase-server'
import { supabaseAdmin } from '@/lib/supabase-admin'

// Permanently deletes an ARCHIVED test send that has never had an approval
// decision (approved or changes requested). Anything with a decision is the
// audit record this product exists to keep, so it can never be deleted here.
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })
  }

  const { data: campaign } = await supabaseAdmin
    .from('campaigns')
    .select('id, client_id, archived_at')
    .eq('id', id)
    .maybeSingle()

  if (!campaign) {
    return NextResponse.json({ error: 'Test not found' }, { status: 404 })
  }

  // Ownership: the campaign's client must belong to this user's team
  // (or have been created by this user).
  const { data: client } = await supabaseAdmin
    .from('clients')
    .select('team_id, user_id')
    .eq('id', campaign.client_id)
    .maybeSingle()

  const { data: membership } = await supabaseAdmin
    .from('team_members')
    .select('team_id')
    .eq('user_id', user.id)
    .maybeSingle()

  const allowed =
    !!client &&
    ((client.team_id && membership?.team_id === client.team_id) || client.user_id === user.id)

  if (!allowed) {
    return NextResponse.json({ error: 'Not authorized' }, { status: 403 })
  }

  if (!campaign.archived_at) {
    return NextResponse.json({ error: 'Archive this test before deleting it' }, { status: 409 })
  }

  const { data: approvals } = await supabaseAdmin
    .from('approvals')
    .select('id, status')
    .eq('campaign_id', id)

  if (approvals?.some(a => a.status !== 'pending')) {
    return NextResponse.json(
      { error: "This test has an approval record and can't be deleted." },
      { status: 409 }
    )
  }

  const { error: reportsError } = await supabaseAdmin.from('reports').delete().eq('campaign_id', id)
  if (reportsError) {
    return NextResponse.json({ error: 'Failed to delete test' }, { status: 500 })
  }

  const { error: approvalsError } = await supabaseAdmin.from('approvals').delete().eq('campaign_id', id)
  if (approvalsError) {
    return NextResponse.json({ error: 'Failed to delete test' }, { status: 500 })
  }

  const { error: campaignError } = await supabaseAdmin.from('campaigns').delete().eq('id', id)
  if (campaignError) {
    return NextResponse.json({ error: 'Failed to delete test' }, { status: 500 })
  }

  return NextResponse.json({ success: true })
}
