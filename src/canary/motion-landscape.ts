/** In the closure of motionScript. No clocks or synthetic progress outside a real transition. */
export const landscapeScript = String.raw`
  let breath;
  function sync(state) {
    breath?.cancel();
    const offline = state === "offline";
    const connected = state === "connected";
    breath = paint(document.querySelector(".cx header strong"), offline ? "offline" : "breath", connected ? 1340 : 1950,
      ({w,h,p,line,dot,accent: ink}) => {
        const phase = p*tau, apart = offline ? ease(p) : 1-ease(p);
        const radius = Math.min(w,h)*.42;
        for (let i=0; i<5; i++) {
          const u=i/4, loose=connected ? (1-ease(p-u*.25)) : 1;
          const contour = a => {
            const r = radius*(.39+.5*u + loose*(.1*Math.sin(3*a+phase+u*3)+.065*Math.cos(5*a-phase)));
            return [w/2+r*Math.cos(a),h/2+r*Math.sin(a)];
          };
          for (const side of [0,Math.PI]) {
            line(contour, side+apart*.42, side+Math.PI-apart*.42, ink, 1.1, .92-u*.54, 32);
          }
        }
        dot(w/2,h/2,2+Math.sin(phase)*.65,ink);
      }, !connected);
  }

  // A short switchback connects the old and new state without implying a percentage.
  function trail({w,h,p,line,dot,accent}) {
    const path = u => [3+(w-6)*u,h*(.55+.23*Math.cos(u*tau*1.5))];
    const at = ease(p*1.4), fade = clamp((1-p)*4);
    line(path,0,1,accent,1,.25*fade);
    line(path,0,at,accent,1.5,fade);
    for (const u of [0,.35,.68,1]) if (at>=u) dot(...path(u),1.65,accent,fade);
    dot(...path(at),2.3,accent,fade);
  }

  // A confirmed milestone leaves a small ridge inside the existing success message.
  function summit({ctx,w,h,p,line,dot,accent,paper,muted}) {
    const peak = .72, height = .34;
    const rise = ease((p-.12)/.55), wind = Math.sin(Math.PI*clamp((p-.28)/.72));
    const ridge = u => h*(height+.48*(1-Math.exp(-Math.abs(u-peak)*7))+
      Math.sin((u-peak)*36)*.038+Math.sin((u-peak)*153)*.014);
    const sky = h*(.82-rise*.54);
    for (let i=4;i>=0;i--) dot(w*.54,sky,h*(.093+.055*i),accent,i ? .045 : .85);
    function band(fn,ink,opacity) {
      ctx.beginPath();
      ctx.moveTo(0,h);
      for(let i=0;i<=260;i++) ctx.lineTo(i*w/260,fn(i/260));
      ctx.lineTo(w,h);
      ctx.fillStyle=paper;
      ctx.fill();
      ctx.fillStyle=ink;
      ctx.globalAlpha=opacity;
      ctx.fill();
      ctx.globalAlpha=1;
    }
    band(u=>h*(.61+.11*Math.cos(18*u)+.05*Math.sin(43*u)+.018*Math.sin(162*u)),muted,.2);
    band(ridge,accent,.18);
    for(let i=0;i<16;i++) line(u=>[w*u,ridge(u)+i*4],0,1,accent,i ? .6 : 1.4,i ? .24 : .87,260);
    const climb = ease(p/.34);
    const trail = u => [w*u,ridge(u)];
    line(trail,.16,.16+.56*climb,accent,2.5,1-rise*.7,160);
    dot(...trail(.16+.56*climb),3.5,accent);
    const x=w*peak, y=height*h, top=y-h*.25*ease((p-.29)/.14);
    line(u=>[x,y+u*(top-y)],0,1,accent,1.6,1,2);
    const length=Math.min(h*.33,w*.2)*ease((p-.36)/.15);
    if (length>0) {
      ctx.beginPath();
      for(let i=0;i<=40;i++) {
        const u=i/40;
        ctx.lineTo(x+length*u,top+u*(3+wind*4*Math.sin(7*u-36*p)));
      }
      ctx.lineTo(x,top+h*.13);
      ctx.fillStyle=accent;
      ctx.fill();
    }
    for(let i=0;i<42;i++) {
      const flight=clamp((p-.36-.17*Math.sin(i*7)**2)/.43);
      const alpha=Math.sin(Math.PI*flight);
      if (alpha<.01) continue;
      const start=peak-.12*Math.sin(i*16)**2;
      dot(w*(start+flight*(.11+.21*Math.cos(i)**2)),ridge(start)-h*alpha*(.03+.12*Math.sin(i*5)**2),
        .7+(i%3)*.22,i%4 ? paper : accent,alpha);
    }
  }
`;
