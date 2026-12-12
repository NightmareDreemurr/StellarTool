"""Run against a locally built Host DLL on two ephemeral loopback ports only.

Usage from anywhere: python3 tests/input-stream-smoke.py [path-to-Host.dll]
"""
from http.client import HTTPConnection
import base64,json,os,secrets,socket,struct,subprocess,sys,tempfile,time
from pathlib import Path
root=Path(__file__).resolve().parents[1]
dll=Path(sys.argv[1]).resolve() if len(sys.argv)>1 else root/'src/StellarTool.Host/bin/Release/net8.0/StellarTool.Host.dll'
if not dll.is_file():raise SystemExit('Build Host Release first or pass its compiled DLL')
with tempfile.TemporaryDirectory(prefix='stellar-host-ws-smoke-') as tmp:
    reservations=[socket.socket() for _ in range(2)]
    for s in reservations:s.bind(('127.0.0.1',0))
    management,display=(s.getsockname()[1] for s in reservations)
    cfg={'server':{'host':'127.0.0.1','managementPort':management,'displayPort':display}}
    (Path(tmp)/'config.json').write_text(json.dumps(cfg)); token=secrets.token_hex(32)
    (Path(tmp)/'bridge-token.txt').write_text(token)
    for s in reservations:s.close()
    proc=subprocess.Popen(['dotnet',str(dll)],env={**os.environ,'STELLAR_TOOL_HOME':tmp},stdout=subprocess.DEVNULL)
    clients=[]
    def http(port,path,data=None,credential=token):
        conn=HTTPConnection('127.0.0.1',port,timeout=2)
        conn.request('GET' if data is None else 'POST',path,None if data is None else json.dumps(data),{'Content-Type':'application/json','X-Stellar-Token':credential})
        res=conn.getresponse();ret=res.status,dict(res.getheaders()),res.read();conn.close();return ret
    def ws(port,origin=None):
        s=socket.create_connection(('127.0.0.1',port),timeout=2);clients.append(s);f=s.makefile('rb')
        s.sendall((f'GET /api/input-stream HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: {base64.b64encode(os.urandom(16)).decode()}\r\nOrigin: {origin or f"http://127.0.0.1:{port}"}\r\n\r\n').encode())
        code=f.readline().split()[1]
        while f.readline() not in (b'\r\n',b''):pass
        return code,f
    def read(f):
        h=f.read(2);assert h and h[0]==0x81,h
        n=h[1]&127
        if n==126:n=struct.unpack('!H',f.read(2))[0]
        if n==127:n=struct.unpack('!Q',f.read(8))[0]
        return json.loads(f.read(n))
    def next_matching(f,condition):
        for _ in range(12):
            r=read(f)
            if condition(r):return r
        raise ValueError('matching expected frame not received')
    def players(key=0):
        return [{'player':i,'touchAvailable':True,'keysAvailable':True,'touchMask':'200000001' if key else '000000000','keyMask':key} for i in range(2)]
    def packet(sequence,**changes):
        return dict(schemaVersion=1,inputSessionId='a'*32,sequence=sequence,source='game-input',touchSource='game-touch-state',keySource='game-button-state',sampleAgeMs=0,players=players(),**changes)
    try:
        for i in range(600):
            try:
                if http(display,'/api/health')[0]==200:break
            except OSError:
                if proc.poll() is not None:raise RuntimeError('Host exited during startup')
                time.sleep(.05)
        else:raise ValueError('host failed to start')
        assert ws(display,'http://example.invalid')[0]==b'403'
        sockets=[ws(display) for _ in range(7)];assert all(status==b'101' for status,_ in sockets)
        assert http(display,'/api/input-ingest',packet(1))[0]==403
        assert http(management,'/api/input-ingest',packet(1),credential='invalid')[0]==403
        assert http(management,'/api/input-ingest',packet(1,padding='x'*25000))[0]==413
        r=http(management,'/api/input-ingest',packet(1))
        assert r[0]==200 and r[1]['X-Stellar-Input-Events']=='1',r
        for _,f in sockets:assert next_matching(f,lambda p:p['sequence']==1)['reset']
        r=http(management,'/api/input-ingest',packet(2,events=[dict(players=players(key),sampleSequence=i,sampleAgeMs=0) for i,key in enumerate([1,0],1)]))
        assert r[0]==200,r
        for _,f in sockets:
            p=next_matching(f,lambda p:p['sequence']==2 and not p['heartbeat'])
            assert p['connected'] and [e['players'][0]['keyMask'] for e in p['events']]==[1,0],p
        p=json.loads(http(display,'/api/input')[2]);assert p['schemaVersion']==1 and p['players'][0]['keyMask']==0 and 'events' not in p
        for _,f in sockets:
            p=next_matching(f,lambda p:p['sequence']==2 and not p['connected']);assert p['reset'] and p['heartbeat'] and not p['players'][0]['keyMask']
        print('seven real WS clients: authenticated v1/v1+events ingress, fanout, stale heartbeat, latest-only GET; wrong-origin WS/display-port ingest rejected')
    finally:
        for s in clients:s.close()
        if proc.poll() is None:proc.terminate()
        try:proc.wait(timeout=5)
        except subprocess.TimeoutExpired:proc.kill();proc.wait()
    assert proc.returncode==0, f'Host shutdown returned {proc.returncode}'
