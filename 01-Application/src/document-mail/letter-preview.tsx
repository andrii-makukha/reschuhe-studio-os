import Image from 'next/image';
import type {Locale} from '@/localization/messages';
import {useLocalization} from '@/localization/localization-provider';
import type {studioLetter} from './letter';
import {mailText} from './text';

export function LetterPreview({letter,language,file}:{letter:ReturnType<typeof studioLetter>;language:Locale;file?:string}){
  const {locale}=useLocalization(),m=mailText[locale];
  return <><p className="mail-subject"><strong>{m.subject}</strong> · {letter.subject}</p>
    <article className="mail-letter" lang={language} aria-label={m.preview}>
      <header><Image src="/brand/reschuhe-mail-mark.png" alt="" width={36} height={36} unoptimized/><strong>ReSchuhe Studio</strong></header>
      <div><p className="mail-reference">{letter.reference}</p><h3>{letter.title}</h3>
        {letter.paragraphs.map(s=><p key={s}>{s}</p>)}{file&&<p className="mail-file">{file}</p>}
        <p className="mail-closing">{letter.closing}</p></div>
    </article></>;
}
