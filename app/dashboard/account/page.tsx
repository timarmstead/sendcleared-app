'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import DashboardHeader from '@/components/DashboardHeader'

type BrandInfo = {
  plan: string
  role: string
  canWhiteLabel: boolean
  brand_name: string | null
  brand_logo_url: string | null
}

type Subscription = {
  plan: string
  status: string
  current_period_end: string | null
  stripe_customer_id: string | null
}

export default function AccountPage() {
  const [email, setEmail] = useState('')
  const [subscription, setSubscription] = useState<Subscription | null>(null)
  const [loading, setLoading] = useState(true)
  const [openingPortal, setOpeningPortal] = useState(false)
  const [portalError, setPortalError] = useState<string | null>(null)
  const [brandInfo, setBrandInfo] = useState<BrandInfo | null>(null)
  const [brandName, setBrandName] = useState('')
  const [logoFile, setLogoFile] = useState<File | null>(null)
  const [logoPreview, setLogoPreview] = useState<string | null>(null)
  const [savingBrand, setSavingBrand] = useState(false)
  const [brandError, setBrandError] = useState<string | null>(null)
  const [brandSaved, setBrandSaved] = useState(false)
  const router = useRouter()

  useEffect(() => {
    loadAccount()
  }, [])

  async function loadAccount() {
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      router.push('/login')
      return
    }
    setEmail(user.email || '')

    const { data } = await supabase
      .from('subscriptions')
      .select('plan, status, current_period_end, stripe_customer_id')
      .eq('user_id', user.id)
      .maybeSingle()

    setSubscription(data)
    await loadBrand()
    setLoading(false)
  }

  async function loadBrand() {
    try {
      const res = await fetch('/api/brand')
      if (!res.ok) return
      const data: BrandInfo = await res.json()
      setBrandInfo(data)
      setBrandName(data.brand_name || '')
    } catch {
      // branding card simply won't show
    }
  }

  function handleLogoChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0] || null
    setBrandError(null)
    setBrandSaved(false)
    if (!file) {
      setLogoFile(null)
      setLogoPreview(null)
      return
    }
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setBrandError('Logo must be a PNG, JPG or WebP image.')
      e.target.value = ''
      return
    }
    if (file.size > 1024 * 1024) {
      setBrandError('Logo must be under 1 MB.')
      e.target.value = ''
      return
    }
    setLogoFile(file)
    setLogoPreview(URL.createObjectURL(file))
  }

  async function saveBrand(removeLogo = false) {
    setSavingBrand(true)
    setBrandError(null)
    setBrandSaved(false)
    try {
      const form = new FormData()
      form.append('name', brandName)
      if (removeLogo) form.append('remove_logo', '1')
      else if (logoFile) form.append('logo', logoFile)
      const res = await fetch('/api/brand', { method: 'POST', body: form })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to save branding')
      setLogoFile(null)
      setLogoPreview(null)
      setBrandSaved(true)
      await loadBrand()
    } catch (err: any) {
      setBrandError(err.message)
    } finally {
      setSavingBrand(false)
    }
  }

  async function openBillingPortal() {
    setOpeningPortal(true)
    setPortalError(null)
    try {
      const res = await fetch('/api/billing-portal', { method: 'POST' })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to open billing portal')
      window.location.href = data.url
    } catch (err: any) {
      setPortalError(err.message)
      setOpeningPortal(false)
    }
  }

  const currentPlan = subscription?.status === 'active' ? subscription.plan : 'free'
  const hasStripeAccount = !!subscription?.stripe_customer_id

  if (loading) {
    return (
      <div style={{ padding: '3rem', fontFamily: '-apple-system, sans-serif' }}>
        Loading...
      </div>
    )
  }

  return (
    <div style={{
      minHeight: '100vh',
      background: '#f7f7f5',
      fontFamily: '-apple-system, sans-serif',
    }}>
      <DashboardHeader />

      <div style={{ maxWidth: '700px', margin: '0 auto', padding: '2.5rem 2rem' }}>
        <h1 style={{ fontSize: '1.4rem', fontWeight: 800, color: '#134e8e', marginBottom: '1.5rem' }}>
          Account
        </h1>

        {/* Profile card */}
        <div style={{
          background: '#fff',
          border: '1px solid rgba(0,0,0,0.09)',
          borderRadius: '12px',
          padding: '1.5rem',
          marginBottom: '1rem',
        }}>
          <p style={{
            fontSize: '11px', fontWeight: 700, color: '#9a9891',
            textTransform: 'uppercase', letterSpacing: '.07em', marginBottom: '10px',
          }}>
            Profile
          </p>
          <p style={{ fontSize: '14px', color: '#0f1117' }}>{email}</p>
        </div>

        {/* Subscription card */}
        <div style={{
          background: '#fff',
          border: '1px solid rgba(0,0,0,0.09)',
          borderRadius: '12px',
          padding: '1.5rem',
        }}>
          <p style={{
            fontSize: '11px', fontWeight: 700, color: '#9a9891',
            textTransform: 'uppercase', letterSpacing: '.07em', marginBottom: '10px',
          }}>
            Subscription
          </p>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
            <p style={{ fontSize: '20px', fontWeight: 800, color: '#134e8e' }}>
              {currentPlan.charAt(0).toUpperCase() + currentPlan.slice(1)}
            </p>
            {currentPlan !== 'free' && (
              <span style={{
                background: '#eaf3de', color: '#27500a', fontSize: '11px', fontWeight: 700,
                padding: '3px 10px', borderRadius: '20px',
              }}>
                Active
              </span>
            )}
          </div>

          {subscription?.current_period_end && currentPlan !== 'free' && (
            <p style={{ fontSize: '13px', color: '#5a5a56', marginBottom: '1.25rem' }}>
              Renews {new Date(subscription.current_period_end).toLocaleDateString()}
            </p>
          )}

          {currentPlan === 'free' && (
            <p style={{ fontSize: '13px', color: '#5a5a56', marginBottom: '1.25rem' }}>
              You're on the free plan. Upgrade any time for unlimited approval links and more.
            </p>
          )}

          {portalError && (
            <p style={{ color: '#791f1f', fontSize: '12px', marginBottom: '10px' }}>{portalError}</p>
          )}

          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
            {hasStripeAccount && (
              <button
                onClick={openBillingPortal}
                disabled={openingPortal}
                style={{
                  padding: '10px 18px',
                  borderRadius: '8px',
                  border: '1.5px solid rgba(19,78,142,0.25)',
                  background: 'transparent',
                  color: '#134e8e',
                  fontSize: '13px',
                  fontWeight: 600,
                  cursor: openingPortal ? 'default' : 'pointer',
                }}
              >
                {openingPortal ? 'Opening…' : 'Manage subscription'}
              </button>
            )}
            <button
              onClick={() => router.push('/dashboard/billing')}
              style={{
                padding: '10px 18px',
                borderRadius: '8px',
                border: 'none',
                background: '#134e8e',
                color: '#fff',
                fontSize: '13px',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              {currentPlan === 'free' ? 'View plans' : 'Change plan'}
            </button>
          </div>
        </div>

        {/* Branding card */}
        {brandInfo && (
          <div style={{
            background: '#fff',
            border: '1px solid rgba(0,0,0,0.09)',
            borderRadius: '12px',
            padding: '1.5rem',
            marginTop: '1rem',
          }}>
            <p style={{
              fontSize: '11px', fontWeight: 700, color: '#9a9891',
              textTransform: 'uppercase', letterSpacing: '.07em', marginBottom: '10px',
            }}>
              White-label branding
            </p>

            {!brandInfo.canWhiteLabel ? (
              <>
                <p style={{ fontSize: '13px', color: '#5a5a56', marginBottom: '1rem', lineHeight: 1.5 }}>
                  Show your own logo and name on client approval pages instead of SendCleared.
                  Available on the Agency and Studio plans.
                </p>
                <button
                  onClick={() => router.push('/dashboard/billing')}
                  style={{
                    padding: '10px 18px', borderRadius: '8px', border: 'none',
                    background: '#134e8e', color: '#fff', fontSize: '13px', fontWeight: 600, cursor: 'pointer',
                  }}
                >
                  View plans
                </button>
              </>
            ) : (
              <>
                <p style={{ fontSize: '13px', color: '#5a5a56', marginBottom: '1rem', lineHeight: 1.5 }}>
                  Your logo and name replace SendCleared at the top of every client approval page.
                  Leave both empty to keep SendCleared branding.
                </p>

                <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#0f1117', marginBottom: '5px' }}>
                  Agency name
                </label>
                <input
                  type="text"
                  value={brandName}
                  maxLength={60}
                  disabled={brandInfo.role !== 'owner'}
                  onChange={(e) => { setBrandName(e.target.value); setBrandSaved(false) }}
                  placeholder="e.g. Acme Email Studio"
                  style={{
                    width: '100%', padding: '10px 12px', borderRadius: '8px',
                    border: '1px solid rgba(0,0,0,0.14)', fontSize: '14px', color: '#0f1117',
                    marginBottom: '1rem',
                  }}
                />

                <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#0f1117', marginBottom: '5px' }}>
                  Logo
                </label>
                {(logoPreview || brandInfo.brand_logo_url) && (
                  <div style={{
                    background: '#f7f7f5', border: '1px solid rgba(0,0,0,0.09)', borderRadius: '8px',
                    padding: '12px', marginBottom: '8px', display: 'flex', justifyContent: 'center',
                  }}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={logoPreview || brandInfo.brand_logo_url || ''}
                      alt="Logo preview"
                      style={{ maxHeight: '40px', maxWidth: '200px', objectFit: 'contain' }}
                    />
                  </div>
                )}
                {brandInfo.role === 'owner' && (
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={handleLogoChange}
                    style={{ fontSize: '13px', marginBottom: '4px' }}
                  />
                )}
                <p style={{ fontSize: '11px', color: '#9a9891', marginBottom: '1rem' }}>
                  Recommended size: 600 × 120 px (a wide logo, about 5:1). It displays at up to 240 × 44 px, so this stays sharp on high-resolution screens. PNG, JPG or WebP, up to 1 MB. A transparent or white background works best.
                </p>

                {brandError && (
                  <p style={{ color: '#791f1f', fontSize: '12px', marginBottom: '10px' }}>{brandError}</p>
                )}
                {brandSaved && (
                  <p style={{ color: '#27500a', fontSize: '12px', marginBottom: '10px' }}>✓ Branding saved</p>
                )}

                {brandInfo.role === 'owner' ? (
                  <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                    <button
                      onClick={() => saveBrand(false)}
                      disabled={savingBrand}
                      style={{
                        padding: '10px 18px', borderRadius: '8px', border: 'none',
                        background: '#f26600', color: '#fff', fontSize: '13px', fontWeight: 600,
                        cursor: savingBrand ? 'default' : 'pointer',
                      }}
                    >
                      {savingBrand ? 'Saving…' : 'Save branding'}
                    </button>
                    {brandInfo.brand_logo_url && (
                      <button
                        onClick={() => saveBrand(true)}
                        disabled={savingBrand}
                        style={{
                          padding: '10px 18px', borderRadius: '8px',
                          border: '1.5px solid rgba(19,78,142,0.25)', background: 'transparent',
                          color: '#134e8e', fontSize: '13px', fontWeight: 600,
                          cursor: savingBrand ? 'default' : 'pointer',
                        }}
                      >
                        Remove logo
                      </button>
                    )}
                  </div>
                ) : (
                  <p style={{ fontSize: '12px', color: '#5a5a56' }}>Only the team owner can change branding.</p>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
