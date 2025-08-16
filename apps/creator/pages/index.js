
import React, { useEffect, useState, useRef } from 'react'
const API = process.env.NEXT_PUBLIC_API_BASE_URL || 'http://localhost:4000'

function Cropper({ onCropped }){
  const [imgUrl, setImgUrl] = useState(null)
  const imgRef = useRef(null); const canvasRef = useRef(null)
  function handleFile(e){ const f=e.target.files[0]; if(!f) return; setImgUrl(URL.createObjectURL(f)) }
  function doCrop(){
    const img=imgRef.current, canvas=canvasRef.current; if(!img||!canvas) return
    const target=9/16, w=img.naturalWidth, h=img.naturalHeight
    let sx=0,sy=0,sw=w,sh=h; const r=w/h
    if(r>target){ sw=Math.round(h*target); sx=Math.round((w-sw)/2) } else if (r<target){ sh=Math.round(w/target); sy=Math.round((h-sh)/2) }
    canvas.width=1080; canvas.height=1920; const ctx=canvas.getContext('2d'); ctx.drawImage(img,sx,sy,sw,sh,0,0,1080,1920)
    canvas.toBlob(b=>{ if(!b) return; onCropped(new File([b],'poster.jpg',{type:'image/jpeg'})) }, 'image/jpeg', 0.9)
  }
  return (<div style={{border:'1px solid #ddd',padding:12,borderRadius:8}}>
    <p>Crop poster to 9:16 (1080×1920)</p>
    <input type="file" accept="image/*" onChange={handleFile}/>
    {imgUrl && <div style={{display:'flex',gap:12,marginTop:8}}>
      <img ref={imgRef} src={imgUrl} style={{maxWidth:240,border:'1px solid #ccc'}}/>
      <canvas ref={canvasRef} style={{border:'1px dashed #ccc'}}/>
    </div>}
    <div style={{marginTop:8}}><button onClick={doCrop} disabled={!imgUrl}>Crop & Upload</button></div>
  </div>)
}

export default function Creator(){
  const [logged, setLogged] = useState(false)
  const [email, setEmail] = useState('test@example.com')
  const [password, setPassword] = useState('test123')
  const [notice, setNotice] = useState('')
  const [batchId, setBatchId] = useState('')
  const [title, setTitle] = useState('My First Series')
  const [description, setDescription] = useState('A gripping short drama told in vertical bites. '.repeat(3).slice(0,120))
  const [isAlwaysFree, setIsAlwaysFree] = useState(false)
  const [episodes, setEpisodes] = useState([{ index:1, duration:75, uploaded:false }])
  useEffect(()=>{ fetch(API+'/creator/web/me',{credentials:'include'}).then(r=>{ if(r.ok) setLogged(true) }) },[])

  if (!logged) return (
    <div style={{maxWidth:420,margin:'80px auto',padding:24,border:'1px solid #ddd',borderRadius:12}}>
      <h2>Creator Login</h2>
      <input value={email} onChange={e=>setEmail(e.target.value)} placeholder="Email" style={{width:'100%',padding:8,margin:'8px 0'}}/>
      <input type="password" value={password} onChange={e=>setPassword(e.target.value)} placeholder="Password" style={{width:'100%',padding:8,margin:'8px 0'}}/>
      <button onClick={async()=>{
        const r = await fetch(API+'/creator/login',{ method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({email,password}), credentials:'include' })
        if (r.status === 403) { alert('Not approved. Apply in the mobile app.'); return }
        if (r.ok) setLogged(true); else alert('Login failed')
      }}>Sign in</button>
    </div>
  )

  const initBatch = async()=>{
    const r = await fetch(API+'/creator/uploads/init',{ method:'POST', headers:{'Content-Type':'application/json'}, credentials:'include', body: JSON.stringify({ title, description, isAlwaysFree }) })
    const j = await r.json(); if(!r.ok){ alert(j.error||'Failed'); return } ; setBatchId(j.batchId)
  }
  const uploadPosterCropped = async(file)=>{
    if (!batchId) await initBatch()
    const form = new FormData(); form.append('poster', file)
    const r = await fetch(API+`/creator/uploads/${batchId}/poster`, { method:'POST', body: form, credentials:'include' })
    const j = await r.json().catch(()=>({}))
    if (!r.ok) { alert(j.message||'Poster rejected — auto-deleted. Needs ≥1080×1920 and 9:16.'); return }
    setNotice('Poster uploaded ✅')
  }
  const pickEpisode = async(i, file)=>{
    if (!batchId) await initBatch()
    const ep = episodes[i]
    const r = await fetch(API+`/creator/uploads/${batchId}/episodes/directUpload`, { method:'POST', headers:{'Content-Type':'application/json'}, credentials:'include', body: JSON.stringify({ index: ep.index, expectedDuration: ep.duration }) })
    const j = await r.json(); if(!r.ok){ alert(j.error||'Failed to prepare upload'); return }
    const up = await fetch(j.uploadURL, { method:'POST', body: (()=>{ const f = new FormData(); f.append('file', file); return f })() })
    if (!up.ok) { alert('Upload failed (file auto-deleted on failure). Please retry.'); return }
    const next=[...episodes]; next[i].uploaded=true; setEpisodes(next)
  }

  return (
    <div style={{padding:24}}>
      <h1>Creator Portal</h1>
      <p>{notice}</p>

      <section>
        <h3>Payouts</h3>
        <button onClick={async()=>{ const r=await fetch(API+'/creator/stripe/status',{credentials:'include'}); const j=await r.json(); if(!r.ok||!j.connected) alert('Not connected to Stripe. Start onboarding.'); else alert(`Connected: payouts=${j.payouts_enabled}`) }}>Check Connect Status</button>{' '}
        <button onClick={async()=>{ const r=await fetch(API+'/creator/stripe/init',{method:'POST',credentials:'include'}); const j=await r.json(); if(!r.ok){ alert('Failed'); return } window.location.href=j.onboardingUrl }}>Start/Resume Onboarding</button>{' '}
        <button onClick={async()=>{ const j = await fetch(API+'/creator/payouts/summary',{credentials:'include'}).then(r=>r.json()); alert(JSON.stringify(j)) }}>View Payout Summary</button>{' '}
        <button onClick={async()=>{ const j = await fetch(API+'/creator/payouts/execute',{method:'POST',credentials:'include'}).then(r=>r.json()); alert(JSON.stringify(j)) }}>Execute Pending Payouts</button>
      </section>

      <section style={{marginTop:16}}>
        <h3>Series</h3>
        <input value={title} onChange={e=>setTitle(e.target.value)} placeholder="Title" style={{width:'100%',padding:8,margin:'8px 0'}} />
        <textarea value={description} onChange={e=>setDescription(e.target.value)} placeholder="Description (50–300 chars)" rows={4} style={{width:'100%',padding:8,margin:'8px 0'}} />
        <label><input type="checkbox" checked={isAlwaysFree} onChange={e=>setIsAlwaysFree(e.target.checked)} /> Always Free</label>
        <div style={{ marginTop:8 }}>
          <Cropper onCropped={uploadPosterCropped} />
        </div>
      </section>

      <section style={{ marginTop:16 }}>
        <h3>Episodes (55–92s each)</h3>
        {episodes.map((e,i)=>(
          <div key={i} style={{ border:'1px solid #ddd', padding:8, borderRadius:8, marginBottom:8 }}>
            <b>Episode {e.index}</b> — Duration <input value={e.duration} onChange={ev=>{ const n=[...episodes]; n[i].duration=Number(ev.target.value)||e.duration; setEpisodes(n) }} style={{width:60}} /> s
            <input type="file" accept="video/mp4,video/quicktime,video/*" onChange={ev=>{ if (ev.target.files?.[0]) (async()=>{ if(!batchId) await initBatch(); await pickEpisode(i, ev.target.files[0]); })() }} />
            {e.uploaded ? ' ✅ Uploaded' : ''}
          </div>
        ))}
        <button onClick={()=>setEpisodes(arr=>[...arr, { index: (arr[arr.length-1]?.index||0)+1, duration:75, uploaded:false }])}>Add Episode</button>
      </section>
    </div>
  )
}
