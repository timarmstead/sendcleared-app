import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase-server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { canWhiteLabel } from '@/lib/plans'

const BUCKET = 'brand-logos'
const MAX_LOGO_BYTES = 1024 * 1024 // 1 MB
const MAX_NAME_LENGTH = 60

const EXT_BY_TYPE: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
}

// Check the real file signature, not just the type the browser claims.
function matchesSignature(type: string, bytes: Uint8Array): boolean {
  if (type === 'image/png') {
    return bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
  }
  if (type === 'image/jpeg') {
    return bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
  }
  if (type === 'image/webp') {
    return (
      bytes.length > 12 &&
      bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
    )
  }
  return false
}

async function getContext() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: NextResponse.json({ error: 'Not authenticated' }, { status: 401 }) }

  const { data: membership } = await supabase
    .from('team_members')
    .select('team_id, role')
    .eq('user_id', user.id)
    .maybeSingle()

  if (!membership) {
    return { error: NextResponse.json({ error: 'No team found for this account' }, { status: 404 }) }
  }

  const { data: subscription } = await supabaseAdmin
    .from('subscriptions')
    .select('plan, status')
    .eq('team_id', membership.team_id)
    .maybeSingle()

  const plan = subscription?.status === 'active' ? subscription.plan : 'free'
  return { teamId: membership.team_id as string, role: membership.role as string, plan: plan as string }
}

export async function GET() {
  const ctx = await getContext()
  if ('error' in ctx) return ctx.error

  const { data: team } = await supabaseAdmin
    .from('teams')
    .select('brand_name, brand_logo_url')
    .eq('id', ctx.teamId)
    .single()

  return NextResponse.json({
    plan: ctx.plan,
    role: ctx.role,
    canWhiteLabel: canWhiteLabel(ctx.plan),
    brand_name: team?.brand_name ?? null,
    brand_logo_url: team?.brand_logo_url ?? null,
  })
}

export async function POST(request: NextRequest) {
  const ctx = await getContext()
  if ('error' in ctx) return ctx.error

  if (ctx.role !== 'owner') {
    return NextResponse.json({ error: 'Only the team owner can change branding.' }, { status: 403 })
  }
  if (!canWhiteLabel(ctx.plan)) {
    return NextResponse.json(
      { error: 'White-label branding is available on the Agency and Studio plans.' },
      { status: 403 }
    )
  }

  let form: FormData
  try {
    form = await request.formData()
  } catch {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  }

  const rawName = form.get('name')
  const logo = form.get('logo')
  const removeLogo = form.get('remove_logo') === '1'

  const updates: Record<string, string | null> = {}

  if (typeof rawName === 'string') {
    const name = rawName.trim()
    if (name.length > MAX_NAME_LENGTH) {
      return NextResponse.json({ error: `Name must be ${MAX_NAME_LENGTH} characters or fewer.` }, { status: 400 })
    }
    updates.brand_name = name || null
  }

  const { data: team } = await supabaseAdmin
    .from('teams')
    .select('brand_logo_path')
    .eq('id', ctx.teamId)
    .single()
  const oldPath: string | null = team?.brand_logo_path ?? null

  if (logo instanceof File && logo.size > 0) {
    const ext = EXT_BY_TYPE[logo.type]
    if (!ext) {
      return NextResponse.json({ error: 'Logo must be a PNG, JPG or WebP image.' }, { status: 400 })
    }
    if (logo.size > MAX_LOGO_BYTES) {
      return NextResponse.json({ error: 'Logo must be under 1 MB.' }, { status: 400 })
    }
    const buffer = new Uint8Array(await logo.arrayBuffer())
    if (!matchesSignature(logo.type, buffer)) {
      return NextResponse.json({ error: 'That file does not look like a valid image.' }, { status: 400 })
    }

    const path = `${ctx.teamId}/logo-${Date.now()}.${ext}`
    const { error: uploadError } = await supabaseAdmin.storage
      .from(BUCKET)
      .upload(path, buffer, { contentType: logo.type, upsert: false })

    if (uploadError) {
      console.error('Logo upload failed:', uploadError)
      return NextResponse.json({ error: 'Logo upload failed. Please try again.' }, { status: 500 })
    }

    const { data: pub } = supabaseAdmin.storage.from(BUCKET).getPublicUrl(path)
    updates.brand_logo_url = pub.publicUrl
    updates.brand_logo_path = path
  } else if (removeLogo) {
    updates.brand_logo_url = null
    updates.brand_logo_path = null
  }

  if (Object.keys(updates).length === 0) {
    return NextResponse.json({ error: 'Nothing to update.' }, { status: 400 })
  }

  const { error: updateError } = await supabaseAdmin
    .from('teams')
    .update(updates)
    .eq('id', ctx.teamId)

  if (updateError) {
    console.error('Brand update failed:', updateError)
    return NextResponse.json({ error: 'Failed to save branding.' }, { status: 500 })
  }

  // Tidy up the previous logo file once the new state is saved
  if (oldPath && ('brand_logo_path' in updates) && updates.brand_logo_path !== oldPath) {
    await supabaseAdmin.storage.from(BUCKET).remove([oldPath])
  }

  return NextResponse.json({
    success: true,
    brand_name: updates.brand_name ?? undefined,
    brand_logo_url: 'brand_logo_url' in updates ? updates.brand_logo_url : undefined,
  })
}
