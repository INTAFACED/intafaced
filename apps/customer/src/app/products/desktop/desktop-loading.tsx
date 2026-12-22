const TAPE = Array.from({ length: 5 }, (_, i) => i);
const FIELDS = Array.from({ length: 5 }, (_, i) => i);
const ROWS = Array.from({ length: 14 }, (_, i) => i);
const SIDE_ROWS = Array.from({ length: 9 }, (_, i) => i);

export function DesktopLoading({ label, rail }: { label: string; rail: boolean }) {
  return (
    <div className="ws room-loading wy-load" data-side={rail || undefined} role="status" aria-busy="true">
      <div className="ws-main">
        <div className="wy-load__row">
          <div className="wy-load__pane">
            <div className="wy-load__head">
              <span className="wy-load__words">{label}…</span>
              <i />
            </div>
            <i className="wy-load__figure" />
            <i className="wy-load__chart" />
          </div>
          <div className="wy-load__pane">
            <div className="wy-load__head">
              <i />
            </div>
            {SIDE_ROWS.slice(0, 6).map((row) => (
              <i key={row} className="wy-load__pair" />
            ))}
          </div>
        </div>
        <div className="wy-load__strip">
          <i />
          <i />
          <i />
        </div>
        <div className="wy-load__table">
          <div className="wy-load__head">
            <i />
          </div>
          {ROWS.map((row) => (
            <i key={row} className="wy-load__line" />
          ))}
        </div>
      </div>
      {rail && (
        <div className="ws-side">
          <div className="wy-load__pane">
            <div className="wy-load__head">
              <i />
            </div>
            {SIDE_ROWS.map((row) => (
              <i key={row} className="wy-load__pair" />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export function WayInLoading({ label }: { label: string }) {
  return (
    <div className="ws room-loading wy-load" data-side role="status" aria-busy="true">
      <div className="ws-main">
        <div className="wy-load__tape">
          {TAPE.map((cell) => (
            <div key={cell}>
              <i />
              <i />
            </div>
          ))}
        </div>
        <div className="wy-load__table" data-fill="">
          <div className="wy-load__head">
            <span className="wy-load__words">{label}…</span>
            <i />
          </div>
          {ROWS.map((row) => (
            <i key={row} className="wy-load__line" />
          ))}
        </div>
        <div className="wy-load__row" data-even="">
          {[0, 1].map((pane) => (
            <div key={pane} className="wy-load__pane">
              <div className="wy-load__head">
                <i />
              </div>
              {SIDE_ROWS.slice(0, 3).map((row) => (
                <i key={row} className="wy-load__pair" />
              ))}
            </div>
          ))}
        </div>
      </div>
      <div className="ws-side">
        <div className="wy-load__pane">
          <div className="wy-load__head">
            <i />
          </div>
          <i className="wy-load__key" />
          {FIELDS.map((field) => (
            <i key={field} className="wy-load__field" />
          ))}
        </div>
      </div>
    </div>
  );
}
