import glob, os, numpy as np, soundfile as sf, soxr, kaldi_native_fbank as knf, onnxruntime as ort, json
M='' + os.environ.get('MILO_VM_MODELS', 'tools/voice/match/models/') + ''
MODELS={'campplus':(M+'3dspeaker_speech_campplus_sv_en_voxceleb_16k.onnx',1),'resnet34':(M+'wespeaker_en_voxceleb_resnet34.onnx',0)}
def load(p):
    d,sr=sf.read(p,dtype='float32')
    if d.ndim>1: d=d.mean(1)
    if sr!=16000: d=soxr.resample(d,sr,16000)
    return d
def trim(d):
    # keep 20 ms frames above 2% of the loudest frame (+ 100 ms padding)
    f=320; n=len(d)//f
    if n<3: return d
    e=np.sqrt((d[:n*f].reshape(n,f)**2).mean(1)); on=np.where(e>0.02*e.max())[0]
    if not len(on): return d
    a=max(0,(on[0]-5)*f); b=min(len(d),(on[-1]+6)*f); return d[a:b]
def fbank(d,scale):
    o=knf.FbankOptions(); o.frame_opts.dither=0; o.frame_opts.samp_freq=16000; o.mel_opts.num_bins=80
    fb=knf.OnlineFbank(o); fb.accept_waveform(16000,(d*(32768 if scale==0 else 1)).tolist()); fb.input_finished()
    x=np.array([fb.get_frame(i) for i in range(fb.num_frames_ready)],dtype=np.float32)
    return x-x.mean(0)
sess={k:ort.InferenceSession(v[0]) for k,v in MODELS.items()}
def emb(k,d):
    x=fbank(d,MODELS[k][1])[None]; s=sess[k]; e=s.run(None,{s.get_inputs()[0].name:x})[0][0]; return e/np.linalg.norm(e)
jake=sorted(glob.glob('' + os.environ.get('MILO_VOICE_DIR', os.path.expanduser('~/Milo Logs/voice/jake')) + '/*/*.wav')); imp=sorted(glob.glob('' + os.environ.get('MILO_VM_TEST_VOICES', 'tools/voice/match/test-voices') + '/*.wav'))
enroll=[p for p in jake if any(f'near-{i:03d}-' in p for i in range(11,21))]
test=[p for p in jake if p not in enroll]
aud={p:trim(load(p)) for p in jake+imp}
res={}
for k in MODELS:
    for win in [None,1.5]:
        cut=lambda d: d if win is None else d[:int(win*16000)]
        E=np.mean([emb(k,aud[p]) for p in enroll],0); E/=np.linalg.norm(E)
        g={p:float(emb(k,cut(aud[p]))@E) for p in test}; i={p:float(emb(k,cut(aud[p]))@E) for p in imp}
        gi=np.array(list(g.values())); ii=np.array(list(i.values()))
        ths=np.sort(np.concatenate([gi,ii])); far=np.array([(ii>=t).mean() for t in ths]); frr=np.array([(gi<t).mean() for t in ths])
        eer=float(((far+frr)/2)[np.argmin(abs(far-frr))])
        t0=float(ii.max())+1e-6  # zero test voices accepted
        t1=float(np.quantile(ii,0.99))
        row={'eer':round(eer*100,2),'impostor_max':round(float(ii.max()),3),'genuine_min':round(float(gi.min()),3)}
        for name,t in [('far0',t0),('far1',t1)]:
            row[name]={'thr':round(t,3),'missed_jake':{c:f"{sum(1 for p,v in g.items() if f'/{c}/' in p and v<t)}/{sum(1 for p in g if f'/{c}/' in p)}" for c in ['near','far','noisy']}}
        res[f'{k} {"full" if win is None else f"first {win}s"}']=row
print(json.dumps(res,indent=1))
