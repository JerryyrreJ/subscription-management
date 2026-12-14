// These frames are only used at capture time. The public page ships one static
// image per locale and theme, not an iframe, browser mock, or the capture script.
export function deviceStage({desktop, tablet, phone, theme, locale, icon, social}) {
  const zh = locale === 'zh-CN';
  const dark = theme === 'dark';
  const background = dark ? '#141414' : '#f6f6f6';
  const title = zh ? '未来 7 天或 30 天，哪些订阅会扣款？' : 'What renews in the next 7 or 30 days?';
  return `<!DOCTYPE html>
<html lang="${locale}">
<meta charset="utf-8">
<style>
  * { box-sizing: border-box }
  body { margin: 0; background: ${background}; overflow:hidden; color:#212226; font-family:Arial,sans-serif }
  header { display:flex; align-items:center; gap:12px; margin:34px 72px 0; font-size:32px; letter-spacing:-1.6px }
  header img { width:42px; border-radius:11px }
  header span { margin-left:auto; font-size:24px; letter-spacing:-.5px; color:#52565a }
  main { width:2232px; height:1116px; position:absolute; left:0; top:0; transform-origin:0 0 }
  .post { left:72px; top:87px; transform:scale(.4731) }
  .device { position:absolute; background:linear-gradient(124deg,#d4d6d8,#656566 18%,#b8b9bb 42%,#5d5e63 75%,#bcc0c3);
    border:1px solid #646568; padding:3px;
    box-shadow:0 3px 6px #0003,0 16px 25px -12px #0004,0 25px 65px -20px #0003 }
  .device:before { content:''; position:absolute; z-index:-1; left:3%; right:3%; bottom:-6px; height:15px;
    border-radius:50%; background:#13171c85; filter:blur(10px) }
  .device div { height:100%; background:black; border-radius:inherit }
  .device img { display:block; width:100%; height:100%; object-fit:contain }
  .laptop { left:252px; top:43px; width:1556px; height:990px; border-radius:36px 36px 10px 10px }
  .laptop div { padding:19px 14px 31px; border-radius:32px 32px 7px 7px; background:#101112 }
  .laptop img { border-radius:15px 15px 0 0 }
  .laptop:after { content:''; position:absolute; width:8px; height:8px; border-radius:100%;
    background:radial-gradient(circle at 25% 40%,#3c4147,#242d34 30%,#090909 50%); top:7px; left:50% }
  .base { position:absolute; width:1764px; height:35px; left:148px; top:1027px;
    background:linear-gradient(180deg,#d9dbddaa,#f7f8fa33 8%,transparent 30%,#0002 48%,#252729aa 100%),
      linear-gradient(90deg,#777,#f4f4f6 1%,#bcbfc2 3%,#d9dadd 9%,#d9dadd 91%,#bcbfc2 97%,#f4f4f6 99%,#777);
    box-shadow:0 6px 8px -3px #0004; border-radius:3px 3px 56px 56px / 3px 3px 23px 23px }
  .base:after { content:''; display:block; margin:auto; width:254px; height:15px; border-radius:0 0 18px 18px;
    background:linear-gradient(90deg,#a0a0a3,#d6d6d7 8%,#c5c7c9 94%,#969798); box-shadow:inset 0 -2px 3px #0002 }
  .tablet { left:1671px; top:359px; width:516px; height:702px; border-radius:40px; box-shadow:-12px 14px 40px -6px #0004,0 5px 6px #0003 }
  .tablet div { padding:21px; border-radius:36px }
  .tablet img { border-radius:18px }
  .tablet:after { position:absolute; content:''; left:-4px; top:88px; width:4px; height:43px; background:#999; border-radius:2px; box-shadow:0 52px #999 }
  .phone { left:47px; top:473px; width:280px; height:604px; border-radius:53px; box-shadow:9px 14px 32px -6px #0004,0 5px 6px #0003 }
  .phone div { padding:8px; border-radius:50px }
  .phone img { object-fit:contain; padding:23px 0 3px; border-radius:42px; background:${dark?'#131416':'white'} }
  .phone:after { content:''; position:absolute; left:50%; top:19px; width:80px; height:18px; transform:translateX(-50%);
    border-radius:30px; background:radial-gradient(circle at 87% 47%,#172335 1%,#111118 3%,#050505 6%) }
  .phone:before { bottom:-4px }
  .phone i { position:absolute; top:148px; left:-4px; width:4px; height:41px; background:#959699; border-radius:3px; box-shadow:0 -58px #959699,0 51px #959699,282px 36px #959699 }
</style>
${social ? '<header><img src="'+icon+'"><strong>SteadyRenew</strong><span>'+title+'</span></header>' : ''}
<main class="${social ? 'post' : ''}">
  <section class="laptop device"><div><img src="${desktop}"></div></section>
  <div class="base"></div>
  <section class="tablet device"><div><img src="${tablet}"></div></section>
  <section class="phone device"><div><img src="${phone}"></div><i></i></section>
</main>
</html>`;
}
