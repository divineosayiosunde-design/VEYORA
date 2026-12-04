import { useState } from 'react'
import { ArrowLeft, ArrowRight, Eye, EyeOff, LockKeyhole } from 'lucide-react'
import './App.css'

type Props = { onCreateAccount: () => void }
export default function LoginPage({ onCreateAccount }: Props) {
  const [email,setEmail]=useState('')
  const [password,setPassword]=useState('')
  const [notice,setNotice]=useState('')
  const [busy,setBusy]=useState(false)
  const [showPassword,setShowPassword]=useState(false)
  const [user,setUser]=useState<{name:string;username:string}|null>(null)
  const login=async(e:React.FormEvent)=> {
    e.preventDefault(); setBusy(true); setNotice('')
    try {
      const response=await fetch((import.meta.env.VITE_API_URL||(import.meta.env.PROD?'/api':'http://localhost:4000/api'))+'/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password})})
      const result=await response.json()
      if(!response.ok) throw new Error(result.error||'Could not sign in.')
      localStorage.setItem('verya_token',result.token)
      localStorage.setItem('verya_user',JSON.stringify(result.user))
      setUser(result.user); setNotice('')
    } catch(error) { setNotice(error instanceof Error?error.message:'Could not reach the VEYORA API. Check that the backend is running.') }
    finally { setBusy(false) }
  }
  return <main className="auth-page">
    <a className="brand auth-brand" href="/"><span className="brand-mark">v</span> VEYORA</a>
    <section className="auth-card">
      {user ? <div className="auth-success">
        <span className="auth-icon"><LockKeyhole/></span><div className="eyebrow">Signed in</div><h1>Welcome back,<br/><em>{user.name}</em></h1>
        <p>Your VEYORA account is ready. You’re signed in as <b>@{user.username}</b>.</p>
        <button className="button button-green" onClick={()=>window.location.assign('/dashboard')}>Go to dashboard <ArrowRight size={16}/></button>
      </div> : <>
        <button className="back-link" onClick={()=>window.location.assign('/')}><ArrowLeft size={15}/> Back to VEYORA</button>
        <div className="eyebrow"><span className="pulse"/> Your people are here</div>
        <h1>Welcome<br/><em>back.</em></h1>
        <p className="auth-lede">Sign in to pick up where you left off.</p>
        <form className="auth-form" onSubmit={login}>
          <label htmlFor="login-email">Email address</label>
          <input id="login-email" type="email" autoComplete="email" required placeholder="you@example.com" value={email} onChange={e=>setEmail(e.target.value)}/>
          <label htmlFor="login-password">Password</label>
          <div className="password-field"><input id="login-password" type={showPassword?'text':'password'} autoComplete="current-password" required placeholder="Your password" value={password} onChange={e=>setPassword(e.target.value)}/><button type="button" aria-label={showPassword?'Hide password':'Show password'} onClick={()=>setShowPassword(!showPassword)}>{showPassword?<EyeOff size={17}/>:<Eye size={17}/>}</button></div>
          <button type="button" className="forgot-link" onClick={()=>setNotice('Password reset is not configured yet. Contact support to regain access.')}>Forgot password?</button>
          {notice&&<div className="notice" role="alert">{notice}</div>}
          <button className="button button-green auth-submit" disabled={busy}>{busy?'Signing in…':'Sign in'} <ArrowRight size={16}/></button>
        </form>
        <div className="auth-divider"><span>NEW TO VEYORA?</span></div>
        <button className="button button-light auth-create" onClick={onCreateAccount}>Create an account <ArrowRight size={15}/></button>
      </>}
    </section>
    <footer className="auth-footer">Find your people. Find your next thing. <span>© 2026 VEYORA</span></footer>
  </main>
}


