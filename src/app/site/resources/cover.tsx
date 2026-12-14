/** The branded cover card used at the top of a post and on post cards (no image files needed). */
export function Cover({ category, title, small }: { category: string; title: string; small?: boolean }) {
  return (
    <div className={`rp-cover${small ? " small" : ""}`} aria-hidden="true">
      <div className="rp-cover-top"><img src="/margewise-icon.svg" alt="" width={small ? 18 : 24} height={small ? 18 : 24} /><span>Margewise</span></div>
      <b>{title}</b>
      <span className="rp-cover-cat">{category}</span>
      <svg viewBox="0 0 300 80" preserveAspectRatio="none" className="rp-cover-wave">
        <path d="M0 62 C40 58 60 30 95 38 S150 70 190 44 S250 10 300 18 L300 80 L0 80 Z" />
        <polyline points="0,62 40,58 95,38 150,62 190,44 250,22 300,18" />
      </svg>
    </div>
  );
}
