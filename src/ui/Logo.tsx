/** The mark: two 45-degree chamfered carpenter squares framing a tested core block (no ClassCAD cube). */
export function Logo() {
  return (
    <svg className="logo" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M2.5 6.8 6.8 2.5H15V6.2H6.8V15H2.5V6.8Z" fill="currentColor" />
      <path d="M21.5 17.2 17.2 21.5H9V17.8H17.2V9H21.5V17.2Z" fill="currentColor" />
      <rect x="9.5" y="9.5" width="5" height="5" fill="var(--accent, #E10600)" />
    </svg>
  );
}
