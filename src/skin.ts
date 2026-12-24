const targets = [":root","body",".btn",".btn-primary",".field",".studio-nav",".nav-rail","[data-player]",".home",".song-inspector","[data-library-tools]","[data-app-dialog]",".label",".pref-title",".status-board",".preferences",".work-shell"];
export const skinTargets = targets.join(" · ");
const tokens = /^--color-(bg|panel|raised|hover|line|line-strong|ink|dim|silver|faint|accent|on-accent|accent-soft|warn|ok)$/;
const properties = /^(color|background-color|border-color|border-radius|border-style|box-shadow|text-shadow|font-family|font-weight|letter-spacing|text-transform|outline-color|accent-color)$/;

// Parse a small flat CSS dialect. Never attach the imported source directly.
export function compileSkin(source:string) {
  if(source.length>16000)throw Error("Keep a skin under 16,000 characters.");
  const css=source.replace(/\/\*[\s\S]*?\*\//g,"").trim();
  if(!css || /[\\@<>]|url\s*\(|!important/i.test(css))throw Error("Use local style rules only. Imports, URLs, escapes and !important are disabled.");
  let rest=css, output="";
  while(rest){
    const block=/^([^{}]+)\{([^{}]+)\}/.exec(rest);
    if(!block)throw Error("Check the braces in your CSS.");
    const selectors=block[1]!.split(",").map(s=>s.trim());
    for(const name of selectors){
      if(!targets.includes(name.replace(/:(hover|focus-visible|active)$/,"")))throw Error("Unsupported selector "+name);
    }
    const lines=block[2]!.split(";").map(s=>s.trim()).filter(Boolean);
    if(!lines.length)throw Error("Add a property inside each rule.");
    output+=selectors.join(",")+" {";
    for(const line of lines){
      const colon=line.indexOf(":");
      if(colon<1)throw Error("Expected a property and value in "+line);
      const key=line.slice(0,colon).trim(), value=line.slice(colon+1).trim();
      const token=tokens.test(key);
      if(!token&&!properties.test(key))throw Error("Unsupported property "+key);
      if(!value || value.length>220 || /[!{}:]|(?:image|paint|attr|env|element|image-set)\s*\(/i.test(value)
          || !CSS.supports(token?"color":key,value))throw Error("Invalid value for "+key);
      if(token && /var\s*\(/i.test(value))throw Error("Use a literal colour for "+key);
      output+=key+": "+value+" !important;";
    }
    output+="}\n";
    rest=rest.slice(block[0].length).trim();
  }
  return output;
}

export const starterSkin = `:root {
  --color-accent: #ffac73;
  --color-on-accent: #19100c;
  --color-accent-soft: #563023;
}
.btn, .field { border-radius: 3px; }
[data-player] { border-color: #d58555; }
.label { letter-spacing: 1px; }`;
