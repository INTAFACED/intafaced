/** A figure in which only the digits that changed move. */
export function Digits({ text }: { text: string }) {
  const all = [...text];
  return (
    <span className="digits">
      <span className="sr">{text}</span>
      <span aria-hidden="true">
        {all.map((digit, i) => (
          <i key={`${all.length - i}${digit}`}>{digit}</i>
        ))}
      </span>
    </span>
  );
}
