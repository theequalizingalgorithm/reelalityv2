
import express from 'express'
import cors from 'cors'
import cookieParser from 'cookie-parser'
import jwt from 'jsonwebtoken'
import path from 'path'
import fs from 'fs'
import multer from 'multer'
import sizeOf from 'image-size'
import { PrismaClient } from '@prisma/client'
import { createDirectUpload, hlsUrlForUid, deleteVideo } from './services/cloudflare.js'
import Stripe from 'stripe'
import { SignJWT, importPKCS8 } from 'jose'
import fetch from 'node-fetch'
import { google } from 'googleapis'

const prisma = new PrismaClient()
const app = express()
const PORT = 4000
const JWT_SECRET = process.env.JWT_SECRET || 'devsecret'
const stripe = process.env.STRIPE_SECRET_KEY ? new Stripe(process.env.STRIPE_SECRET_KEY) : null

app.use(express.json({ limit: '10mb' }))
app.use(cookieParser())
app.use(cors({ origin: [process.env.ADMIN_ORIGIN || 'http://localhost:3000', process.env.CREATOR_ORIGIN || 'http://localhost:3001'], credentials: true }))
app.use('/uploads', express.static(path.join(path.dirname(new URL(import.meta.url).pathname),'../uploads')))

function sign(uid){ return jwt.sign({ uid }, JWT_SECRET, { expiresIn: '7d' }) }
function authBearer(req,res,next){
  const token = (req.headers.authorization||'').replace('Bearer ','')
  if (!token) return res.status(401).json({ error:'no_token' })
  try{ req.uid = jwt.verify(token, JWT_SECRET).uid; next() } catch{ return res.status(401).json({ error:'bad_token' }) }
}
function cookieAuth(name){ return (req,res,next)=>{
  const t = req.cookies[name]
  if (!t) return res.status(401).json({ error:'no_cookie' })
  try{ req.uid = jwt.verify(t, JWT_SECRET).uid; next() } catch{ return res.status(401).json({ error:'bad_cookie' }) }
}}

// Wallet & subs helpers
async function creditCoins(userId, amount, platform, productId, transactionId){
  if (!amount || amount <= 0) return { credited:false }
  try{
    const exists = await prisma.purchaseLedger.findUnique({ where: { platform_transactionId: { platform, transactionId } } })
    if (exists) return { credited:false, reason:'duplicate' }
  }catch(e){}
  await prisma.$transaction(async (tx)=>{
    await tx.purchaseLedger.create({ data: { userId, platform, productId, transactionId, credits: amount, isSubscription: false } })
    let w = await tx.wallet.findUnique({ where: { userId } })
    if (!w) w = await tx.wallet.create({ data: { userId, coins: 0 } })
    await tx.wallet.update({ where:{ userId }, data: { coins: w.coins + amount } })
  })
  return { credited:true }
}
async function upsertSubscription(userId, platform, productId, renewsAt, status='ACTIVE'){
  await prisma.subscriptionEntitlement.upsert({
    where: { userId_platform_productId: { userId, platform, productId } },
    create: { userId, platform, productId, renewsAt, status },
    update: { renewsAt, status }
  })
}
async function recordSubscriptionAttribution(viewerId, seriesId, productId, price){
  try{
    const s = await prisma.series.findUnique({ where: { id: seriesId } })
    if (!s || !s.creatorId) return
    const share = Number(price || 0) * 0.05
    await prisma.subscriptionAttribution.create({ data: { viewerId, creatorId: s.creatorId, productId, amountUSD: share } })
  }catch(e){ console.error('sub attribution error', e) }
}

// Auth
app.post('/auth/login', async (req,res)=>{
  const { email, password } = req.body
  const user = await prisma.user.findUnique({ where: { email } })
  if (!user) return res.status(401).json({ error:'bad_creds' })
  const bcrypt = (await import('bcrypt')).default
  const ok = await bcrypt.compare(password, user.password)
  if (!ok) return res.status(401).json({ error:'bad_creds' })
  res.json({ token: sign(user.id) })
})

// Admin & Creator sessions
app.post('/admin/login', async (req,res)=>{
  const { email, password } = req.body
  const user = await prisma.user.findUnique({ where: { email } })
  if (!user || user.role !== 'ADMIN') return res.status(401).json({ error:'not_admin' })
  const bcrypt = (await import('bcrypt')).default
  const ok = await bcrypt.compare(password, user.password)
  if (!ok) return res.status(401).json({ error:'bad_creds' })
  res.cookie('admin_session', sign(user.id), { httpOnly:true, sameSite:'lax', secure: process.env.ENABLE_SECURE_COOKIES==='true' })
  res.json({ ok:true })
})
app.post('/creator/login', async (req,res)=>{
  const { email, password } = req.body
  const user = await prisma.user.findUnique({ where: { email } })
  if (!user) return res.status(401).json({ error:'bad_creds' })
  const bcrypt = (await import('bcrypt')).default
  const ok = await bcrypt.compare(password, user.password)
  if (!ok) return res.status(401).json({ error:'bad_creds' })
  const appRow = await prisma.creatorApplication.findFirst({ where: { userId: user.id }, orderBy: { createdAt:'desc' } })
  if (!appRow || appRow.status !== 'APPROVED') return res.status(403).json({ error:'not_approved' })
  res.cookie('creator_session', sign(user.id), { httpOnly:true, sameSite:'lax', secure: process.env.ENABLE_SECURE_COOKIES==='true' })
  res.json({ ok:true })
})
app.get('/creator/web/me', cookieAuth('creator_session'), (req,res)=>res.json({ ok:true }))

// Creator applications
app.post('/creator/apply', authBearer, async (req,res)=>{
  const { name, email, pitch } = req.body
  const row = await prisma.creatorApplication.create({ data: { userId: req.uid, name, email, pitch } })
  res.json({ ok:true, applicationId: row.id })
})
app.get('/admin/creator/applications', cookieAuth('admin_session'), async (req,res)=>{
  res.json(await prisma.creatorApplication.findMany({ orderBy: { createdAt:'desc' } }))
})
app.post('/admin/creator/applications/:id/approve', cookieAuth('admin_session'), async (req,res)=>{
  await prisma.creatorApplication.update({ where: { id: req.params.id }, data: { status:'APPROVED' } })
  res.json({ ok:true })
})
app.post('/admin/creator/applications/:id/reject', cookieAuth('admin_session'), async (req,res)=>{
  await prisma.creatorApplication.update({ where: { id: req.params.id }, data: { status:'REJECTED' } })
  res.json({ ok:true })
})

// Uploads (creator & admin mirror)
const posterUpload = multer({ dest: path.join(path.dirname(new URL(import.meta.url).pathname),'../uploads/posters') })
app.post('/creator/uploads/init', cookieAuth('creator_session'), async (req,res)=>{
  const { title, description, isAlwaysFree } = req.body
  if (!title) return res.status(400).json({ error:'title_required' })
  if (!description || description.length < 50 || description.length > 300) return res.status(400).json({ error:'bad_description' })
  const batch = await prisma.uploadBatch.create({ data: { creatorId: req.uid, title, description, isAlwaysFree: !!isAlwaysFree } })
  res.json({ ok:true, batchId: batch.id })
})
app.post('/creator/uploads/:batchId/poster', cookieAuth('creator_session'), posterUpload.single('poster'), async (req,res)=>{
  try{
    const batch = await prisma.uploadBatch.findUnique({ where: { id: req.params.batchId } })
    if (!batch || batch.creatorId != req.uid) return res.status(404).json({ error:'batch_not_found' })
    if (!req.file) return res.status(400).json({ error:'poster_required' })
    const dims = sizeOf(req.file.path); const w = dims.width, h = dims.height; const ratio = w/h
    const okSize = (w >= 1080 && h >= 1920); const okAspect = (ratio >= 0.55 && ratio <= 0.58)
    if (!okSize || !okAspect) {
      try{ fs.unlinkSync(req.file.path) }catch{}
      await prisma.posterFailureLog.create({ data: { batchId: batch.id, reason: (!okSize?'Poster too small':'Poster not 9:16') } })
      await prisma.uploadBatch.update({ where: { id: req.params.batchId }, data: { posterUrl:null, posterWidth:null, posterHeight:null, posterFailureReason: (!okSize?'Poster too small':'Poster not 9:16') } })
      return res.status(400).json({ error:'poster_invalid', message:'Poster auto-deleted. Needs ≥1080×1920 and ~9:16.' })
    }
    const url = `/uploads/posters/${path.basename(req.file.path)}`
    await prisma.uploadBatch.update({ where: { id: req.params.batchId }, data: { posterUrl:url, posterWidth:w, posterHeight:h, posterFailureReason:null } })
    res.json({ ok:true, posterUrl:url, width:w, height:h })
  }catch(e){ console.error('poster upload error', e); res.status(500).json({ error:'server_error' }) }
})
app.post('/creator/uploads/:batchId/episodes/directUpload', cookieAuth('creator_session'), async (req,res)=>{
  const { index, expectedDuration } = req.body
  const batch = await prisma.uploadBatch.findUnique({ where: { id: req.params.batchId } })
  if (!batch || batch.creatorId != req.uid) return res.status(404).json({ error:'batch_not_found' })
  if (!Number.isInteger(index) || index <= 0) return res.status(400).json({ error:'bad_index' })
  const cf = await createDirectUpload()
  await prisma.uploadEpisode.create({ data: { batchId: batch.id, index, duration: expectedDuration||0, cfUid: cf.uid, status:'PROCESSING' } })
  res.json({ ok:true, uploadURL: cf.uploadURL, uid: cf.uid })
})

// Admin mirrors
app.post('/admin/uploads/init', cookieAuth('admin_session'), async (req,res)=>{
  const { title, description, isAlwaysFree } = req.body
  if (!title) return res.status(400).json({ error:'title_required' })
  if (!description || description.length < 50 || description.length > 300) return res.status(400).json({ error:'bad_description' })
  const batch = await prisma.uploadBatch.create({ data: { creatorId: req.uid, title, description, isAlwaysFree: !!isAlwaysFree } })
  res.json({ ok:true, batchId: batch.id })
})
app.post('/admin/uploads/:batchId/poster', cookieAuth('admin_session'), posterUpload.single('poster'), async (req,res)=>{
  try{
    const batch = await prisma.uploadBatch.findUnique({ where: { id: req.params.batchId } })
    if (!batch || batch.creatorId != req.uid) return res.status(404).json({ error:'batch_not_found' })
    if (!req.file) return res.status(400).json({ error:'poster_required' })
    const dims = sizeOf(req.file.path); const w = dims.width, h = dims.height; const ratio = w/h
    const okSize = (w >= 1080 && h >= 1920); const okAspect = (ratio >= 0.55 && ratio <= 0.58)
    if (!okSize || !okAspect) {
      try{ fs.unlinkSync(req.file.path) }catch{}
      await prisma.posterFailureLog.create({ data: { batchId: batch.id, reason: (!okSize?'Poster too small':'Poster not 9:16') } })
      await prisma.uploadBatch.update({ where: { id: req.params.batchId }, data: { posterUrl:null, posterWidth:null, posterHeight:null, posterFailureReason: (!okSize?'Poster too small':'Poster not 9:16') } })
      return res.status(400).json({ error:'poster_invalid', message:'Poster auto-deleted. Needs ≥1080×1920 and ~9:16.' })
    }
    const url = `/uploads/posters/${path.basename(req.file.path)}`
    await prisma.uploadBatch.update({ where: { id: req.params.batchId }, data: { posterUrl:url, posterWidth:w, posterHeight:h, posterFailureReason:null } })
    res.json({ ok:true, posterUrl:url, width:w, height:h })
  }catch(e){ console.error('poster upload error', e); res.status(500).json({ error:'server_error' }) }
})
app.post('/admin/uploads/:batchId/episodes/directUpload', cookieAuth('admin_session'), async (req,res)=>{
  const { index, expectedDuration } = req.body
  const batch = await prisma.uploadBatch.findUnique({ where: { id: req.params.batchId } })
  if (!batch || batch.creatorId != req.uid) return res.status(404).json({ error:'batch_not_found' })
  if (!Number.isInteger(index) || index <= 0) return res.status(400).json({ error:'bad_index' })
  const cf = await createDirectUpload()
  await prisma.uploadEpisode.create({ data: { batchId: batch.id, index, duration: expectedDuration||0, cfUid: cf.uid, status:'PROCESSING' } })
  res.json({ ok:true, uploadURL: cf.uploadURL, uid: cf.uid })
})

// Cloudflare webhook
app.post('/webhooks/cloudflare', async (req,res)=>{
  try{
    const body = req.body || {}
    const uid = body?.data?.uid || body?.uid
    const state = (body?.data?.status?.state || body?.status || '').toLowerCase()
    const meta = { width: body?.data?.input?.width || null, height: body?.data?.input?.height || null, duration: body?.data?.duration ? Math.round(body.data.duration) : null }
    if (!uid) return res.json({ ok:true })
    const ep = await prisma.uploadEpisode.findFirst({ where: { cfUid: uid } })
    if (!ep) return res.json({ ok:true })
    if (state !== 'ready') return res.json({ ok:true })

    const ratio = (meta.width && meta.height) ? (meta.width/meta.height) : null
    const okAspect = ratio ? (ratio >= 0.55 && ratio <= 0.58) : false
    const okDur = meta.duration ? (meta.duration >= 55 && meta.duration <= 92) : false

    if (!okAspect || !okDur) {
      try { await deleteVideo(uid) } catch(e){ console.error('CF delete failed', e) }
      await prisma.uploadEpisode.update({ where: { id: ep.id }, data: {
        status:'REJECTED', width: meta.width, height: meta.height, duration: meta.duration||0,
        failureReason: !okDur ? `Duration ${meta.duration||0}s not in 55–92s` : `Aspect ${(ratio||0).toFixed(2)} not ~9:16`
      }})
      return res.json({ ok:true })
    }

    await prisma.uploadEpisode.update({ where: { id: ep.id }, data: { status:'READY', width: meta.width, height: meta.height, duration: meta.duration||0, hlsUrl: hlsUrlForUid(uid) } })
    const eps = await prisma.uploadEpisode.findMany({ where: { batchId: ep.batchId } })
    const total = eps.reduce((s,e)=> s + (e.duration||0), 0)
    await prisma.uploadBatch.update({ where: { id: ep.batchId }, data: { totalDuration: total, clipCount: eps.length } })
    res.json({ ok:true })
  }catch(e){ console.error('webhook error', e); res.json({ ok:true }) }
})

// Admin approve & publish
app.get('/admin/uploads', cookieAuth('admin_session'), async (req,res)=>{
  res.json(await prisma.uploadBatch.findMany({ orderBy: { createdAt:'desc' } }))
})
app.get('/admin/uploads/:id/episodes', cookieAuth('admin_session'), async (req,res)=>{
  res.json({ episodes: await prisma.uploadEpisode.findMany({ where: { batchId: req.params.id }, orderBy: { index:'asc' } }) })
})
app.post('/admin/uploads/:id/approve', cookieAuth('admin_session'), async (req,res)=>{
  const batch = await prisma.uploadBatch.findUnique({ where: { id: req.params.id } })
  if (!batch) return res.status(404).json({ error:'not_found' })
  const eps = await prisma.uploadEpisode.findMany({ where: { batchId: batch.id }, orderBy: { index:'asc' } })
  if (!batch.posterUrl) return res.status(400).json({ error:'poster_missing' })
  if (!batch.description || batch.description.length < 50 || batch.description.length > 300) return res.status(400).json({ error:'bad_description' })
  if (eps.length === 0) return res.status(400).json({ error:'no_episodes' })
  for (const e of eps) {
    if (e.status !== 'READY') return res.status(400).json({ error:'episode_not_ready', index:e.index })
    if (e.duration < 55 || e.duration > 92) return res.status(400).json({ error:'episode_out_of_range', index:e.index, duration:e.duration })
    const ratio = (e.width && e.height) ? (e.width/e.height) : 0
    if (!(ratio >= 0.55 && ratio <= 0.58)) return res.status(400).json({ error:'episode_bad_aspect', index:e.index, ratio })
  }
  const total = eps.reduce((s,e)=> s + (e.duration||0), 0)
  if (total < 1320 || total > 7200) return res.status(400).json({ error:'total_out_of_range', total })
  const uploader = await prisma.user.findUnique({ where: { id: batch.creatorId } })
  const origin = (uploader && uploader.role === 'ADMIN') ? 'REELALITY' : 'REELCOMM'
  const series = await prisma.series.create({ data: {
    title: batch.title, description: batch.description, origin, creatorId: batch.creatorId, isAlwaysFree: batch.isAlwaysFree,
    totalDuration: total, status:'PUBLISHED', posterUrl: batch.posterUrl, posterWidth: batch.posterWidth, posterHeight: batch.posterHeight
  }})
  for (const e of eps) {
    await prisma.episode.create({ data: { seriesId: series.id, index: e.index, duration: e.duration, hlsUrl: e.hlsUrl, isFree: batch.isAlwaysFree ? true : (e.index <= 15), width: e.width, height: e.height } })
  }
  await prisma.uploadBatch.update({ where: { id: batch.id }, data: { status:'PUBLISHED' } })
  res.json({ ok:true, seriesId: series.id })
})

// Catalog + playback gating
app.get('/series', async (req,res)=>{
  res.json(await prisma.series.findMany({ orderBy: { createdAt:'desc' }, select: { id:true, title:true, description:true, origin:true, posterUrl:true, isAlwaysFree:true } }))
})
app.get('/series/:id', async (req,res)=>{
  const s = await prisma.series.findUnique({ where: { id: req.params.id }, include: { episodes: { orderBy: { index:'asc' } } } })
  if (!s) return res.status(404).json({ error:'not_found' })
  res.json(s)
})
app.post('/episodes/:id/authorize', authBearer, async (req,res)=>{
  try{
    const ep = await prisma.episode.findUnique({ where: { id: req.params.id }, include: { series: true } })
    if (!ep || !ep.hlsUrl) return res.status(404).json({ error:'not_found' })
    const series = ep.series
    const viewerId = req.uid
    if (series.isAlwaysFree || ep.isFree) {
      const token = jwt.sign({ uid: viewerId, episodeId: ep.id }, JWT_SECRET, { expiresIn:'10m' })
      return res.json({ ok:true, token })
    }
    const sub = await prisma.subscriptionEntitlement.findFirst({ where: { userId: viewerId, status: 'ACTIVE' } })
    if (sub) {
      const token = jwt.sign({ uid: viewerId, episodeId: ep.id }, JWT_SECRET, { expiresIn:'10m' })
      return res.json({ ok:true, token })
    }
    const prior = await prisma.viewLedger.findUnique({ where: { viewerId_episodeId: { viewerId: viewerId, episodeId: ep.id } } }).catch(()=>null)
    if (prior) {
      const token = jwt.sign({ uid: viewerId, episodeId: ep.id }, JWT_SECRET, { expiresIn:'10m' })
      return res.json({ ok:true, token })
    }
    let w = await prisma.wallet.findUnique({ where: { userId: viewerId } })
    if (!w || w.coins < 50) return res.status(402).json({ error:'insufficient_coins' })
    await prisma.$transaction(async (tx)=>{
      await tx.wallet.update({ where: { userId: viewerId }, data: { coins: w.coins - 50 } })
      await tx.viewLedger.create({ data: { viewerId, episodeId: ep.id, seriesId: ep.seriesId, creatorId: series.creatorId || 'UNKNOWN', coinsCharged: 50 } })
    })
    const token = jwt.sign({ uid: viewerId, episodeId: ep.id }, JWT_SECRET, { expiresIn:'10m' })
    res.json({ ok:true, token })
  }catch(e){ console.error('authorize error', e); res.status(500).json({ error:'server_error' }) }
})
app.get('/play/:episodeId', async (req,res)=>{
  try{
    const t = req.query.t||''
    const dec = jwt.verify(t, JWT_SECRET)
    if (!dec || !dec.uid || !dec.episodeId) return res.status(401).send('bad token')
    const ep = await prisma.episode.findUnique({ where: { id: req.params.episodeId } })
    if (!ep || !ep.hlsUrl) return res.status(404).send('not found')
    return res.redirect(ep.hlsUrl)
  }catch(e){ return res.status(401).send('expired or invalid') }
})

// Stripe Connect
app.post('/creator/stripe/init', cookieAuth('creator_session'), async (req,res)=>{
  try{
    if (!stripe) return res.status(400).json({ error:'stripe_not_configured' })
    let user = await prisma.user.findUnique({ where: { id: req.uid } })
    if (!user.connectedAccountId) {
      const account = await stripe.accounts.create({ type:'express', capabilities:{ transfers:{ requested:true } } })
      user = await prisma.user.update({ where: { id: req.uid }, data: { connectedAccountId: account.id } })
    }
    const link = await stripe.accountLinks.create({
      account: user.connectedAccountId,
      refresh_url: (process.env.CREATOR_ORIGIN || 'http://localhost:3001') + '/?refresh=1',
      return_url: (process.env.CREATOR_ORIGIN || 'http://localhost:3001') + '/?return=1',
      type: 'account_onboarding'
    })
    res.json({ onboardingUrl: link.url, connectedAccountId: user.connectedAccountId })
  }catch(e){ console.error('stripe init error', e); res.status(500).json({ error:'stripe_error' }) }
})
app.get('/creator/stripe/status', cookieAuth('creator_session'), async (req,res)=>{
  try{
    if (!stripe) return res.status(400).json({ error:'stripe_not_configured' })
    const user = await prisma.user.findUnique({ where: { id: req.uid } })
    if (!user.connectedAccountId) return res.json({ connected:false })
    const acct = await stripe.accounts.retrieve(user.connectedAccountId)
    res.json({ connected:true, payouts_enabled:acct.payouts_enabled, charges_enabled:acct.charges_enabled, details_submitted:acct.details_submitted, account:{ id:acct.id } })
  }catch(e){ console.error('stripe status error', e); res.status(500).json({ error:'stripe_error' }) }
})

// Payouts
app.post('/admin/payouts/generate', cookieAuth('admin_session'), async (req,res)=>{
  try{
    const { periodStart, periodEnd } = req.body
    const start = new Date(periodStart); const end = new Date(periodEnd)
    if (!periodStart || !periodEnd) return res.status(400).json({ error:'period_required' })
    const COIN_USD = parseFloat(process.env.COIN_USD_VALUE || '0.01')
    const coins = await prisma.viewLedger.groupBy({ by:['creatorId'], where:{ createdAt:{ gte:start, lte:end } }, _sum:{ coinsCharged:true } })
    const subs = await prisma.subscriptionAttribution.groupBy({ by:['creatorId'], where:{ createdAt:{ gte:start, lte:end } }, _sum:{ amountUSD:true } })
    const subMap = Object.fromEntries(subs.map(s=>[s.creatorId, Number(s._sum.amountUSD||0)]))
    let results = []
    for (const c of coins){
      const creatorId = c.creatorId
      const coinRevenueUSD = Number(c._sum.coinsCharged||0) * COIN_USD
      const subscriptionRevenueUSD = subMap[creatorId] || 0
      const payoutAmount = coinRevenueUSD * 0.50 + subscriptionRevenueUSD
      const row = await prisma.creatorPayout.create({ data: {
        creatorId, periodStart:start, periodEnd:end, coinRevenue: coinRevenueUSD, subscriptionRevenue: subscriptionRevenueUSD, totalRevenue: coinRevenueUSD + subscriptionRevenueUSD, payoutAmount, status: 'PENDING'
      }})
      results.push({ creatorId, payoutId: row.id, payoutAmount })
    }
    res.json({ ok:true, results })
  }catch(e){ console.error('generate payouts error', e); res.status(500).json({ error:'server_error' }) }
})
app.get('/creator/payouts/summary', cookieAuth('creator_session'), async (req,res)=>{
  const pending = await prisma.creatorPayout.findMany({ where: { creatorId: req.uid, status:'PENDING' }, orderBy:{ periodStart:'desc' } })
  const paid = await prisma.creatorPayout.findMany({ where: { creatorId: req.uid, status:'PAID' }, orderBy:{ paidAt:'desc' }, take: 12 })
  res.json({ pending, paid })
})
app.post('/creator/payouts/execute', cookieAuth('creator_session'), async (req,res)=>{
  try{
    if (!stripe) return res.status(400).json({ error:'stripe_not_configured' })
    const user = await prisma.user.findUnique({ where: { id: req.uid } })
    if (!user.connectedAccountId) return res.status(400).json({ error:'no_connected_account' })
    const rows = await prisma.creatorPayout.findMany({ where: { creatorId: req.uid, status: 'PENDING' } })
    let results = []
    for (const p of rows) {
      const amountCents = Math.max(0, Math.round(Number(p.payoutAmount) * 100))
      if (amountCents <= 0) continue
      try {
        const tr = await stripe.transfers.create({ amount: amountCents, currency: process.env.PLATFORM_CURRENCY || 'usd', destination: user.connectedAccountId, description: `Reelality payout ${new Date(p.periodStart).toISOString().slice(0,10)}-${new Date(p.periodEnd).toISOString().slice(0,10)}` })
        await prisma.creatorPayout.update({ where: { id: p.id }, data: { status:'PAID', paidAt: new Date() } })
        results.push({ id:p.id, ok:true, transferId: tr.id })
      } catch (e) { results.push({ id:p.id, ok:false, error: String(e.message||e) }) }
    }
    res.json({ ok:true, results })
  }catch(e){ console.error('stripe payout error', e); res.status(500).json({ error:'server_error' }) }
})

// IAP verify / restore
app.post('/iap/verify', authBearer, async (req,res)=>{
  const { platform } = req.body
  if (platform === 'apple') return app._router.handle(Object.assign(req,{url:'/iap/apple/verify'}), res)
  if (platform === 'google') return app._router.handle(Object.assign(req,{url:'/iap/google/verify'}), res)
  return res.status(400).json({ error:'unknown_platform' })
})
app.post('/iap/apple/verify', authBearer, async (req,res)=>{
  try{
    const { transactionId, productId, seriesId } = req.body
    const issuer = process.env.APPLE_IAP_ISSUER_ID
    const keyId = process.env.APPLE_IAP_KEY_ID
    const privateKey = (process.env.APPLE_IAP_PRIVATE_KEY||'').replace(/\n/g,'\n')
    const coinMap = { coins_500:500, coins_2000:2000, coins_4000:4000 }
    const subMap = { sub_weekly_7_95:7.95, sub_yearly_89_99:89.99 }
    const isCoins = !!coinMap[productId]; const isSub = !!subMap[productId]
    if (!issuer || !keyId || !privateKey) {
      if (isCoins && transactionId) await creditCoins(req.uid, coinMap[productId], 'apple', productId, transactionId)
      if (isSub) { await upsertSubscription(req.uid, 'apple', productId, null, 'ACTIVE'); if (seriesId) await recordSubscriptionAttribution(req.uid, seriesId, productId, subMap[productId]) }
      return res.json({ ok:true, dev:true, productId, credits: coinMap[productId]||0, subscription: isSub })
    }
    const now = Math.floor(Date.now()/1000)
    const token = await new SignJWT({})
      .setProtectedHeader({ alg: 'ES256', kid: keyId, typ:'JWT' })
      .setIssuer(issuer).setIssuedAt(now).setExpirationTime(now + 180).setAudience('appstoreconnect-v1')
      .sign(await importPKCS8(privateKey, 'ES256'))
    const resp = await fetch(`https://api.storekit.itunes.apple.com/inApps/v1/transactions/${transactionId}`, { headers: { Authorization: `Bearer ${token}` } })
    if (!resp.ok) { const txt = await resp.text(); return res.status(400).json({ error:'apple_lookup_failed', detail: txt }) }
    const data = await resp.json()
    if (data?.productId !== productId) return res.status(400).json({ error:'product_mismatch' })
    if (data?.revocationDate) return res.status(400).json({ error:'revoked' })
    if (isCoins && transactionId) await creditCoins(req.uid, coinMap[productId], 'apple', productId, transactionId)
    if (isSub) { await upsertSubscription(req.uid, 'apple', productId, null, 'ACTIVE'); if (seriesId) await recordSubscriptionAttribution(req.uid, seriesId, productId, subMap[productId]) }
    return res.json({ ok:true, productId, credits: coinMap[productId]||0, subscription: isSub })
  }catch(e){ console.error('apple verify error', e); return res.status(500).json({ error:'server_error' }) }
})
app.post('/iap/google/verify', authBearer, async (req,res)=>{
  try{
    const { purchaseToken, productId, isSubscription, seriesId } = req.body
    const coinMap = { coins_500:500, coins_2000:2000, coins_4000:4000 }
    const subMap = { sub_weekly_7_95:7.95, sub_yearly_89_99:89.99 }
    const svcJson = process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON
    const packageName = process.env.GOOGLE_PACKAGE_NAME
    if (!svcJson || !packageName) {
      const credits = coinMap[productId]||0
      if (!isSubscription && purchaseToken && credits) await creditCoins(req.uid, credits, 'google', productId, purchaseToken)
      if (isSubscription || subMap[productId]) { await upsertSubscription(req.uid, 'google', productId, null, 'ACTIVE'); if (seriesId) await recordSubscriptionAttribution(req.uid, seriesId, productId, subMap[productId]||0) }
      return res.json({ ok:true, dev:true, productId, credits, subscription: !!(isSubscription || subMap[productId]) })
    }
    const creds = JSON.parse(svcJson)
    const auth = new google.auth.GoogleAuth({ credentials: creds, scopes: ['https://www.googleapis.com/auth/androidpublisher'] })
    const androidpublisher = google.androidpublisher({ version: 'v3', auth })
    if (isSubscription) {
      const sub = await androidpublisher.purchases.subscriptionsv2.get({ packageName, token: purchaseToken })
      await upsertSubscription(req.uid, 'google', productId, null, 'ACTIVE')
      if (seriesId) await recordSubscriptionAttribution(req.uid, seriesId, productId, subMap[productId]||0)
      return res.json({ ok:true, productId, subscription:true, data: sub.data })
    } else {
      const prod = await androidpublisher.purchases.products.get({ packageName, productId, token: purchaseToken })
      const p = prod.data
      if (!p || p.purchaseState !== 0) return res.status(400).json({ error:'not_purchased' })
      const credits = coinMap[productId]||0
      if (purchaseToken && credits) await creditCoins(req.uid, credits, 'google', productId, purchaseToken)
      return res.json({ ok:true, productId, credits })
    }
  }catch(e){ console.error('google verify error', e); return res.status(500).json({ error:'server_error' }) }
})
app.post('/iap/restore', authBearer, async (req,res)=>{
  try{
    const { items } = req.body
    if (!Array.isArray(items)) return res.status(400).json({ error:'items_required' })
    const coinMap = { coins_500:500, coins_2000:2000, coins_4000:4000 }
    const subMap = { sub_weekly_7_95:7.95, sub_yearly_89_99:89.99 }
    const results = []
    for (const p of items){
      const platform = p.platform || (p.transactionId ? 'apple' : 'google')
      const productId = p.productId
      if (platform === 'apple'){
        const txid = p.transactionId
        if (coinMap[productId]) await creditCoins(req.uid, coinMap[productId], 'apple', productId, txid)
        if (subMap[productId]) await upsertSubscription(req.uid, 'apple', productId, null, 'ACTIVE')
        results.push({ platform, productId, ok:true })
      } else {
        const token = p.purchaseToken
        const isSub = !!p.isSubscription
        if (!isSub && coinMap[productId]) await creditCoins(req.uid, coinMap[productId], 'google', productId, token)
        if (isSub || subMap[productId]) await upsertSubscription(req.uid, 'google', productId, null, 'ACTIVE')
        results.push({ platform, productId, ok:true })
      }
    }
    res.json({ ok:true, results })
  }catch(e){ console.error('restore error', e); res.status(500).json({ error:'server_error' }) }
})

app.get('/', (req,res)=>res.json({ ok:true }))
app.listen(PORT, ()=>console.log('API on http://localhost:'+PORT))
