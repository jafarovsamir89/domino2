// Rebuild the exact selection from the owner's approved, full-bleed portrait triptychs.
// node scripts/art/import-approved-tables.mjs /path/to/wood.png /path/to/silk.png
// Requires ImageMagick 6 with the WebP delegate. Original artwork is never repainted.
import {readFileSync, copyFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {resolve, join} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../../',import.meta.url));
const sets=[
 ['326829c5d968e2181f575f4d72300be790a17c7edd4a9f1ab1b15c54891f7924',['01-walnut','01-smoked-oak','01-mahogany']],
 ['10b6b0bc34625c2c8ab7968fe9053312f5864ae197d3948bbcb2e1561775a175',['02-pomegranate','02-indigo','02-quince']]
];
const inputs=process.argv.slice(2);
if(inputs.length!==2) throw Error('Pass the two approved triptych PNG files: wood then silk');
for (const [index,input] of inputs.entries()) {
 const src=resolve(input),[expected,names]=sets[index];
 if(createHash('sha256').update(readFileSync(src)).digest('hex')!==expected) throw Error('Unrecognized art (refusing substitute): '+input);
 const [width,height]=execFileSync('identify',['-format','%w %h',src],{encoding:'utf8'}).split(' ').map(Number);
 for(const [i,name] of names.entries()) {
  const x=Math.ceil(i*width/3)+1, end=Math.floor((i+1)*width/3)-1;
  const relative='assets/cosmetics/table/set-'+name+'.webp';
  execFileSync('convert',[src,'-crop',(end-x)+'x'+height+'+'+x+'+0','+repage','-strip','-define','webp:method=6','-quality','86',join(root,relative)]);
  copyFileSync(join(root,relative),join(root,'www',relative));
 }
}
