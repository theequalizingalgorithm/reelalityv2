
import fetch from 'node-fetch'
const CF_ACCOUNT = process.env.CLOUDFLARE_ACCOUNT_ID
const CF_TOKEN = process.env.CLOUDFLARE_STREAM_TOKEN

export async function createDirectUpload(){
  if (!CF_ACCOUNT || !CF_TOKEN) throw new Error('Cloudflare env missing')
  const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${CF_ACCOUNT}/stream/direct_upload`, {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${CF_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ maxDurationSeconds: 120 })
  })
  const j = await res.json()
  if (!j.success) throw new Error('Cloudflare createDirectUpload failed: '+JSON.stringify(j))
  return j.result
}
export function hlsUrlForUid(uid){ return `https://videodelivery.net/${uid}/manifest/video.m3u8` }
export async function deleteVideo(uid){
  if (!CF_ACCOUNT || !CF_TOKEN) throw new Error('Cloudflare env missing')
  const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${CF_ACCOUNT}/stream/${uid}`, {
    method: 'DELETE',
    headers: { 'Authorization': `Bearer ${CF_TOKEN}` }
  })
  const j = await res.json()
  if (!j.success) throw new Error('Cloudflare delete failed: '+JSON.stringify(j))
  return true
}
