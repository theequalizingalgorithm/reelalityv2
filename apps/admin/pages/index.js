
import React, { useState } from 'react'
const API = process.env.NEXT_PUBLIC_API_BASE_URL || 'http://localhost:4000'

export default function Admin(){
  const [logged, setLogged] = useState(false)
  const [email, setEmail] = useState('info@healthytouch.org')
  const [password, setPassword] = useState('P455ward')
  const [apps, setApps] = useState([])
  const [batches, setBatches] = useState([])
  const [episodesBy, setEpisodesBy] = useState({})

  if (!logged) {
    return (
      <div style={{maxWidth:420,margin:'80px auto',padding:24,border:'1px solid #ddd',borderRadius:12}}>
        <h2>Admin Login</h2>
        <input value={email} onChange={e=>setEmail(e.target.value)} placeholder="Email" style={{width:'100%',padding:8,margin:'8px 0'}}/>
        <input type="password" value={password} onChange={e=>setPassword(e.target.value)} placeholder="Password" style={{width:'100%',padding:8,margin:'8px 0'}}/>
        <button onClick={async()=>{
          const r = await fetch(API+'/admin/login',{ method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({email,password}), credentials:'include' })
          if (r.ok) setLogged(true); else alert('Login failed')
        }}>Sign in</button>
      </div>
    )
  }

  return (
    <div style={{padding:24}}>
      <h1>Reelality Admin</h1>

      <section style={{marginTop:16}}>
        <h3>Creator Applications</h3>
        <button onClick={async()=>{ const rows = await fetch(API+'/admin/creator/applications', {credentials:'include'}).then(r=>r.json()); setApps(rows) }}>Load</button>
        <div style={{display:'grid',gap:12,marginTop:12}}>
          {apps.map(a=>(
            <div key={a.id} style={{border:'1px solid #ddd',padding:12,borderRadius:8}}>
              <b>{a.name}</b> — {a.email} — {a.status}<br/>
              <small>{a.pitch||'-'}</small><br/>
              <button onClick={async()=>{ await fetch(API+`/admin/creator/applications/${a.id}/approve`,{method:'POST',credentials:'include'}); alert('Approved') }}>Approve</button>{' '}
              <button onClick={async()=>{ await fetch(API+`/admin/creator/applications/${a.id}/reject`,{method:'POST',credentials:'include'}); alert('Rejected') }}>Reject</button>
            </div>
          ))}
        </div>
      </section>

      <section style={{marginTop:24}}>
        <h3>Upload Batches</h3>
        <button onClick={async()=>{ const rows = await fetch(API+'/admin/uploads',{credentials:'include'}).then(r=>r.json()); setBatches(rows) }}>Load</button>
        <div style={{display:'grid',gap:12,marginTop:12}}>
          {batches.map(b=>(
            <div key={b.id} style={{border:'1px solid #ddd',padding:12,borderRadius:8}}>
              <b>{b.title}</b> — {b.status}<br/>
              Poster: {b.posterUrl ? '✅' : (b.posterFailureReason ? ('❌ '+b.posterFailureReason) : '—')}<br/>
              Desc: {b.description?.length||0} chars • Clips: {b.clipCount} • Total: {b.totalDuration}s<br/>
              <a href="#" onClick={async(e)=>{e.preventDefault(); if(!episodesBy[b.id]){ const ep = await fetch(API+`/admin/uploads/${b.id}/episodes`, {credentials:'include'}).then(r=>r.json()); setEpisodesBy(p=>({...p, [b.id]: ep.episodes})); } else { setEpisodesBy(p=>({...p, [b.id]: undefined})) } }}>{episodesBy[b.id] ? 'Hide' : 'View'} Episodes</a>{' '}
              <button onClick={async()=>{ const r=await fetch(API+`/admin/uploads/${b.id}/approve`,{method:'POST',credentials:'include'}); if(r.ok) alert('Published'); else alert('Failed '+(await r.text())) }}>Approve & Publish</button>
              {episodesBy[b.id] && (
                <div style={{marginTop:8}}>
                  {episodesBy[b.id].map(e=>(
                    <div key={e.id} style={{border:'1px dashed #ccc',padding:8,borderRadius:6,marginBottom:6}}>
                      Episode {e.index} — {e.duration||'?'}s • {e.width||'?'}×{e.height||'?'} • {e.status}
                      {e.failureReason ? <div style={{color:'crimson'}}>❌ {e.failureReason}</div> : <div>✅ OK</div>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      </section>

      <section style={{marginTop:24}}>
        <h3>Upload Reelality Original</h3>
        <AdminUploader />
      </section>

      <section style={{marginTop:24}}>
        <h3>Payouts</h3>
        <AdminPayouts />
      </section>
    </div>
  )
}

function AdminUploader(){
  const API = process.env.NEXT_PUBLIC_API_BASE_URL || 'http://localhost:4000'
  const [batchId, setBatchId] = React.useState('')
  const [title, setTitle] = React.useState('Reelality Pilot')
  const [description, setDescription] = React.useState('Official Reelality Original. '.repeat(5).slice(0,140))
  const [isAlwaysFree, setIsAlwaysFree] = React.useState(false)
  const [episodes, setEpisodes] = React.useState([{ index:1, duration:75, uploaded:false }])
  const [notice, setNotice] = React.useState('')

  const initBatch = async()=>{
    const r = await fetch(API+'/admin/uploads/init',{ method:'POST', headers:{'Content-Type':'application/json'}, credentials:'include', body: JSON.stringify({ title, description, isAlwaysFree }) })
    const j = await r.json(); if(!r.ok){ alert(j.error||'Failed'); return } ; setBatchId(j.batchId)
  }
  const uploadPoster = async(file)=>{
    if (!batchId) await initBatch()
    const form = new FormData(); form.append('poster', file)
    const r = await fetch(API+`/admin/uploads/${batchId}/poster`, { method:'POST', body: form, credentials:'include' })
    const j = await r.json().catch(()=>({}))
    if (!r.ok) { alert(j.message||'Poster rejected'); return }
    setNotice('Poster uploaded ✅')
  }
  const pickEpisode = async(i, file)=>{
    if (!batchId) await initBatch()
    const ep = episodes[i]
    const r = await fetch(API+`/admin/uploads/${batchId}/episodes/directUpload`, { method:'POST', headers:{'Content-Type':'application/json'}, credentials:'include', body: JSON.stringify({ index: ep.index, expectedDuration: ep.duration }) })
    const j = await r.json(); if(!r.ok){ alert(j.error||'Failed to prepare upload'); return }
    const up = await fetch(j.uploadURL, { method:'POST', body: (()=>{ const f = new FormData(); f.append('file', file); return f })() })
    if (!up.ok) { alert('Upload failed'); return }
    const next=[...episodes]; next[i].uploaded=true; setEpisodes(next)
  }

  return (
    <div style={{border:'1px solid #ddd',padding:12,borderRadius:8}}>
      <p>{notice}</p>
      <input value={title} onChange={e=>setTitle(e.target.value)} placeholder="Title" style={{width:'100%',padding:8,margin:'8px 0'}}/>
      <textarea value={description} onChange={e=>setDescription(e.target.value)} rows={3} placeholder="Description (50–300 chars)" style={{width:'100%',padding:8,margin:'8px 0'}}/>
      <label><input type="checkbox" checked={isAlwaysFree} onChange={e=>setIsAlwaysFree(e.target.checked)} /> Always Free</label>
      <div style={{marginTop:8}}>
        <input type="file" accept="image/*" onChange={e=> e.target.files?.[0] && uploadPoster(e.target.files[0]) } />
      </div>
      <div style={{marginTop:8}}>
        {episodes.map((e,i)=>(
          <div key={i} style={{ border:'1px solid #ddd', padding:8, borderRadius:8, marginBottom:8 }}>
            <b>Episode {e.index}</b> — Duration <input value={e.duration} onChange={ev=>{ const n=[...episodes]; n[i].duration=Number(ev.target.value)||e.duration; setEpisodes(n) }} style={{width:60}} /> s
            <input type="file" accept="video/mp4,video/quicktime,video/*" onChange={ev=>{ if (ev.target.files?.[0]) pickEpisode(i, ev.target.files[0]) }} />
            {e.uploaded ? ' ✅ Uploaded' : ''}
          </div>
        ))}
        <button onClick={()=>setEpisodes(arr=>[...arr, { index: (arr[arr.length-1]?.index||0)+1, duration:75, uploaded:false }])}>Add Episode</button>
      </div>
    </div>
  )
}

function AdminPayouts(){
  const API = process.env.NEXT_PUBLIC_API_BASE_URL || 'http://localhost:4000'
  const [periodStart, setStart] = React.useState(new Date(Date.now()-7*24*3600*1000).toISOString().slice(0,10))
  const [periodEnd, setEnd] = React.useState(new Date().toISOString().slice(0,10))
  const [result, setResult] = React.useState(null)
  return (
    <div style={{border:'1px solid #ddd',padding:12,borderRadius:8}}>
      <div>Generate payouts for period:</div>
      <input type="date" value={periodStart} onChange={e=>setStart(e.target.value)} /> — <input type="date" value={periodEnd} onChange={e=>setEnd(e.target.value)} />
      <button onClick={async()=>{ const r = await fetch(API+'/admin/payouts/generate',{ method:'POST', headers:{'Content-Type':'application/json'}, credentials:'include', body: JSON.stringify({ periodStart, periodEnd }) }); const j = await r.json(); setResult(j) }}>Generate</button>
      {result && <pre style={{whiteSpace:'pre-wrap'}}>{JSON.stringify(result,null,2)}</pre>}
    </div>
  )
}
