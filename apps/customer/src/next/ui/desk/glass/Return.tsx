/** The key that does it, as a small drawn cap: on Windows the word "Enter" already stands beside it. */
export const Return = () => (
  <kbd className="returnKey" aria-hidden>
    <svg
      width="11"
      height="11"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M20 5v8H5m0 0 5-5m-5 5 5 5" />
    </svg>
  </kbd>
);
