#!/usr/bin/env python3
"""Builds the big ship.explode.{1,2}.{ogg,mp3} (0.5.23): ~3 s, low, with a sub-bass boom and a long rumbling tail.
Needs numpy + ffmpeg. Run from the repo root:  python3 tools/gen-explosion-big.py
Why: after 0.5.22 Bjorn still heard explosions as "short and high-pitched ... expecting a bigger one".
Layers (all generated layers are GPL, made here):
  1. punch: the pristine Soundza explosion (tools/explosion-src) at normal speed, low-passed at 1.6 kHz, keeps the attack;
  2. body: the same sample slowed to 0.68x (pitched down ~6.7 semitones), low-passed at 1.1 kHz, starting 30 ms in;
  3. sub boom: a sine dropping 85 -> 38 Hz with a fast attack and ~0.55 s decay;
  4. tail: brown-noise rumble (30-180 Hz) decaying over ~1.1 s plus sparse mid debris crackle (500-1800 Hz) until ~2.6 s.
The first 60 ms keep the original punch level; the peak is held at or below -1.5 dBFS; the last 300 ms fade to silence."""
import numpy as np, wave, subprocess, os
sr=48000
ROOT=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
D=os.path.join(ROOT,"client/public/audio/vector-arcade")+"/"
SRC=os.path.join(ROOT,"tools/explosion-src")+"/"
def load(p):
    raw=subprocess.run(["ffmpeg","-loglevel","error","-i",p,"-f","s16le","-ac","1","-ar","48000","-"],check=True,capture_output=True).stdout
    return np.frombuffer(raw,dtype=np.int16).astype(float)/32768
def filt(x,fc,kind,order=2):
    N=len(x); f=np.fft.rfftfreq(N,1/sr); X=np.fft.rfft(x)
    if kind=="lp": H=1/np.sqrt(1+(f/fc)**(2*order))
    else: r=(f/max(fc,1e-6))**(2*order); H=np.sqrt(r/(1+r))
    return np.fft.irfft(X*H,N)
def slow(x,rate):
    n=int(len(x)/rate); t=np.arange(n)*rate
    return np.interp(t,np.arange(len(x)),x)
def rms(x): return np.sqrt(np.mean(x**2))+1e-12
def build(name,total,seed,slow_rate=0.68):
    src=load(SRC+name+".ogg")
    N=int(total*sr); t=np.arange(N)/sr; rng=np.random.default_rng(seed)
    out=np.zeros(N)
    # 1. punch
    punch=filt(src,1100,"lp",3); out[:len(punch)]+=punch
    pref=rms(src[:int(0.06*sr)])
    # 2. pitched-down body
    body=filt(slow(src,slow_rate),800,"lp",2)
    body*=1.15*rms(punch[:int(0.25*sr)])/rms(body[:int(0.25*sr)])
    o=int(0.03*sr); m=min(len(body),N-o); fi=int(0.03*sr)
    ramp=np.ones(m); ramp[:fi]=np.linspace(0,1,fi)
    out[o:o+m]+=body[:m]*ramp
    # 3. sub boom
    fsub=38+47*np.exp(-t/0.18); ph=2*np.pi*np.cumsum(fsub)/sr
    sub=np.sin(ph)*np.minimum(1,t/0.012)*np.exp(-t/0.55)
    sub*=0.9*np.abs(punch).max()/np.abs(sub).max()
    out+=sub
    # 4. tail rumble + debris crackle
    brown=np.cumsum(rng.standard_normal(N)); brown-=np.linspace(brown[0],brown[-1],N)
    rum=filt(filt(brown,180,"lp",2),30,"hp",2)
    env=np.minimum(1,t/0.08)*np.exp(-np.maximum(t-0.25,0)/1.05)
    rum=rum/rms(rum)*env
    crackle=np.zeros(N)
    n_cr=int(26*total)
    for k in range(n_cr):
        at=rng.uniform(0.25,total-0.35); L=int(rng.uniform(0.012,0.05)*sr); i=int(at*sr)
        g=rng.standard_normal(L)*np.exp(-np.arange(L)/(0.006*sr))
        crackle[i:i+L]+=g*(0.4+0.6*(1-at/total))
    crackle=filt(filt(crackle,1100,"lp",2),300,"hp",2)
    crackle=crackle/(rms(crackle[crackle!=0]) if np.any(crackle) else 1)
    tail=rum+0.16*crackle
    tail*=0.55*rms(punch[:int(0.25*sr)])/rms(tail[:int(0.4*sr)])
    out+=tail
    fo=int(0.3*sr); out[-fo:]*=np.linspace(1,0,fo)**1.5
    # keep the punch: match the original level over the first 60 ms
    out*=pref/rms(out[:int(0.06*sr)])
    # soft peak control that leaves the attack alone: tanh limiting above -4 dBFS, then cap at -1.5 dBFS
    lim=10**(-4/20); a=np.abs(out); over=a>lim
    out[over]=np.sign(out[over])*(lim+(10**(-1.5/20)-lim)*np.tanh((a[over]-lim)/(10**(-1.5/20)-lim)))
    pk=np.abs(out).max()
    if pk>10**(-1.5/20): out*=10**(-1.5/20)/pk
    return out
if __name__=="__main__":
    for name,seed in [("ship.explode.1",21),("ship.explode.2",22)]:
        y=build(name,3.0,seed)
        p=os.path.join(ROOT,"tools","."+name+".wav")
        w=wave.open(p,"wb"); w.setnchannels(1); w.setsampwidth(2); w.setframerate(sr)
        w.writeframes((np.clip(y,-1,1)*32767).astype(np.int16).tobytes()); w.close()
        subprocess.run(["ffmpeg","-loglevel","error","-y","-i",p,"-c:a","libopus","-b:a","64k","-ar","48000","-ac","1",D+name+".ogg"],check=True)
        subprocess.run(["ffmpeg","-loglevel","error","-y","-i",p,"-c:a","libmp3lame","-b:a","96k","-ar","48000","-ac","1",D+name+".mp3"],check=True)
        os.remove(p); print(name,"done")
