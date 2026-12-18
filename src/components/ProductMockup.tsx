import type { ReactNode } from 'react';

/**
 * Product-shot mockups drawn in CSS around the product's own cover image, so every
 * listing gets a "stock mockup" look (book, envelope, video player, notebook...) without
 * separate artwork. Sizes are percentages of the card so it scales with the grid.
 */

function Cover({ src, name, className = '' }: { src: string | null; name: string; className?: string }) {
  return src ? (
    <img src={src} alt="" className={`h-full w-full object-cover ${className}`} loading="lazy" decoding="async" />
  ) : (
    <div className={`flex h-full w-full items-center justify-center bg-[radial-gradient(circle_at_30%_20%,rgba(105,183,255,0.45),transparent_60%),linear-gradient(160deg,#1A2B52,#070B16)] p-[8%] text-center ${className}`}>
      <span className="font-display text-[clamp(0.8rem,2.2vw,1.35rem)] font-black uppercase leading-[1.05] tracking-tight text-white">{name}</span>
    </div>
  );
}

/** Book standing up from the bottom edge: cover, spine shading and a soft floor shadow. */
function Book({ src, name, paper = false }: { src: string | null; name: string; paper?: boolean }) {
  return (
    <div className="absolute bottom-[-6%] left-1/2 h-[84%] -translate-x-1/2 transition duration-500 group-hover:-translate-y-[3%]" style={{ aspectRatio: '0.72' }}>
      <div className="absolute inset-0 overflow-hidden rounded-r-[3px] rounded-l-[1px] shadow-[0_30px_60px_-12px_rgba(0,0,0,.8),0_0_0_1px_rgba(255,255,255,.06)]">
        <Cover src={src} name={name} />
        {/* spine: crease and highlight along the left edge */}
        <div className="pointer-events-none absolute inset-y-0 left-0 w-[7%] bg-gradient-to-r from-black/45 via-white/15 to-transparent" />
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-br from-white/10 via-transparent to-black/20" />
      </div>
      {paper && <div className="absolute inset-y-[1%] -right-[3%] -z-10 w-full rounded-r-[3px] bg-[repeating-linear-gradient(90deg,#f4f4f4_0_1px,#dcdcdc_1px_2px)]" aria-hidden />}
    </div>
  );
}

/** Letter coming out of a dark envelope (e-mail course). */
function Envelope({ src, name }: { src: string | null; name: string }) {
  return (
    <div className="absolute inset-x-0 bottom-0 h-full">
      <div className="absolute bottom-[-4%] left-1/2 h-[86%] -translate-x-1/2 overflow-hidden rounded-[3px] shadow-[0_20px_40px_-10px_rgba(0,0,0,.7)] transition duration-500 group-hover:-translate-y-[4%]" style={{ aspectRatio: '0.78' }}>
        <Cover src={src} name={name} />
      </div>
      {/* envelope back flaps and front pocket */}
      <div className="absolute bottom-0 left-1/2 h-[46%] w-[62%] -translate-x-1/2 bg-gradient-to-b from-[#2a2a2a] to-[#0c0c0c] [clip-path:polygon(0_0,50%_48%,100%_0,100%_100%,0_100%)] shadow-2xl" />
      <div className="absolute bottom-0 left-1/2 h-[46%] w-[62%] -translate-x-1/2 bg-gradient-to-t from-black/60 to-transparent [clip-path:polygon(0_100%,50%_40%,100%_100%)]" />
    </div>
  );
}

/** Light player window with the cover as the video frame, controls and a scrub bar. */
function Player({ src, name, audio = false }: { src: string | null; name: string; audio?: boolean }) {
  return (
    <div className="absolute bottom-[-4%] left-1/2 w-[64%] -translate-x-1/2 overflow-hidden rounded-t-xl bg-[#f6f6f4] p-[2.2%] pb-0 shadow-[0_30px_60px_-12px_rgba(0,0,0,.85)] transition duration-500 group-hover:-translate-y-[3%]">
      <div className="flex items-baseline justify-between gap-2 px-[2%] pt-[1%]">
        <span className="truncate text-[clamp(0.55rem,1.1vw,0.8rem)] font-medium text-neutral-900">{name}</span>
        <span className="shrink-0 text-[clamp(0.4rem,0.7vw,0.5rem)] text-neutral-500">{audio ? '12:40 / 48:15' : '3:55 / 9:48'}</span>
      </div>
      <div className="mx-[2%] mt-[1.5%] h-[2px] rounded bg-neutral-300"><div className="h-full w-[38%] rounded bg-neutral-800" /></div>
      <div className="relative mt-[3%] aspect-[16/9] overflow-hidden rounded-t-md">
        {audio ? (
          <div className="flex h-full items-center justify-center gap-[3%] bg-white px-[6%]">
            <div className="h-[70%] shrink-0 overflow-hidden rounded-md shadow-lg" style={{ aspectRatio: '1' }}><Cover src={src} name={name} /></div>
            <div className="flex h-[60%] flex-1 items-center gap-[2%]" aria-hidden>
              {Array.from({ length: 24 }, (_, i) => <span key={i} className="flex-1 rounded-full bg-neutral-300" style={{ height: `${25 + ((i * 37) % 70)}%` }} />)}
            </div>
          </div>
        ) : (
          <Cover src={src} name={name} />
        )}
        <div className="absolute inset-0 flex items-center justify-center gap-[6%]" aria-hidden>
          <span className="h-[14%] rounded-full bg-black/35" style={{ aspectRatio: '1' }} />
          <span className="flex h-[24%] items-center justify-center rounded-full bg-black/55 backdrop-blur" style={{ aspectRatio: '1' }}>
            <svg viewBox="0 0 24 24" className="h-1/2 w-1/2 translate-x-[8%] fill-white"><path d="M8 5v14l11-7z" /></svg>
          </span>
          <span className="h-[14%] rounded-full bg-black/35" style={{ aspectRatio: '1' }} />
        </div>
      </div>
    </div>
  );
}

/** Spiral-bound notebook with ring binding along the top. */
function Notebook({ src, name }: { src: string | null; name: string }) {
  return (
    <div className="absolute bottom-[-6%] left-1/2 h-[80%] -translate-x-1/2 transition duration-500 group-hover:-translate-y-[3%]" style={{ aspectRatio: '0.85' }}>
      <div className="absolute inset-0 overflow-hidden rounded-md shadow-[0_30px_60px_-12px_rgba(0,0,0,.85)]"><Cover src={src} name={name} /></div>
      <div className="absolute -top-[4%] inset-x-[6%] flex justify-between" aria-hidden>
        {Array.from({ length: 11 }, (_, i) => <span key={i} className="h-[clamp(10px,2.2vw,18px)] w-[3px] rounded-full bg-gradient-to-b from-neutral-200 to-neutral-500" />)}
      </div>
    </div>
  );
}

/** Clipboard holding the cover sheet. */
function Clipboard({ src, name }: { src: string | null; name: string }) {
  return (
    <div className="absolute bottom-[-6%] left-1/2 h-[82%] -translate-x-1/2 rounded-lg bg-[#2b2b2b] p-[3.5%] pt-[9%] shadow-[0_30px_60px_-12px_rgba(0,0,0,.85)] transition duration-500 group-hover:-translate-y-[3%]" style={{ aspectRatio: '0.74' }}>
      <div className="h-full w-full overflow-hidden rounded-sm"><Cover src={src} name={name} /></div>
      <div className="absolute left-1/2 top-[1.5%] h-[9%] w-[34%] -translate-x-1/2 rounded-md bg-gradient-to-b from-neutral-300 to-neutral-500 shadow" aria-hidden />
    </div>
  );
}

const MOCKUPS: Record<string, (p: { src: string | null; name: string }) => ReactNode> = {
  book: (p) => <Book {...p} />,
  guide: (p) => <Book {...p} paper />,
  workbook: (p) => <Notebook {...p} />,
  prompt_pack: (p) => <Notebook {...p} />,
  checklist: (p) => <Clipboard {...p} />,
  template: (p) => <Clipboard {...p} />,
  mini_course: (p) => <Envelope {...p} />,
  video: (p) => <Player {...p} />,
  audio: (p) => <Player {...p} audio />,
};

/** Dark grid stage with the format's mockup. */
export function ProductMockup({ format, src, name }: { format?: string | null; src: string | null; name: string }) {
  const render = MOCKUPS[format ?? ''] ?? MOCKUPS.guide;
  return (
    <div
      className="relative aspect-[16/9] overflow-hidden rounded-[22px] bg-[#121212] ring-1 ring-inset ring-white/10"
      style={{ backgroundImage: 'linear-gradient(rgba(255,255,255,.045) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,.045) 1px,transparent 1px)', backgroundSize: '28px 28px' }}
    >
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_50%_100%,rgba(255,255,255,.06),transparent_65%)]" aria-hidden />
      {render({ src, name })}
    </div>
  );
}
