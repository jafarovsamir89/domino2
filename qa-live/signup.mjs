const base=process.env.BETTER_AUTH_URL, origin=process.env.GAME_WEB_URL;
const tests=[["qa-alpha@example.test","QA Alpha"],["qa-bravo@example.test","QA Bravo"],["qa-catalog@example.test","QA Catalog"]];
for(const [i,[email,name]] of tests.entries()){
 const url=base+"/api/auth/sign-up/email";
 const body={name,email,password:"local-only-dummy-fixture-38%Pass",callbackURL:"/dashboard",rememberMe:true};
 const response=await fetch(url,{method:"POST",headers:{"content-type":"application/json",origin},body:JSON.stringify(body)});
 const raw=await response.json();
 if(!response.ok)throw Error("signup "+name+" "+response.status+" "+JSON.stringify(raw));
 const token=response.headers.get("set-auth-token")||raw.token;
 if(!token||!/^[-A-Za-z0-9._~%+/=]+$/.test(token))throw Error("invalid local test token");
 const check=await fetch(base+"/api/platform/game-token",{headers:{origin,authorization:"Bearer "+token}});
 const player=await check.json();
 if(!check.ok||!player.token||!player.player?.id)throw Error("mint "+name+" "+check.status+" "+JSON.stringify({...player,token:undefined,sessionToken:undefined}));
 process.stdout.write("export DOMINO_SESSION_"+["A","B","CATALOG"][i]+"='"+token+"'\n");
}
