export default class {
  onBegin() { this.t0 = Date.now(); }
  onTestBegin(test) { console.log(`LAB begin +${((Date.now() - this.t0) / 1000).toFixed(1)} ${test.title.slice(0, 60)}`); }
  onStepEnd(test, result, step) {
    let depth = 0; for (let p = step.parent; p; p = p.parent) depth += 1;
    if (step.duration < 300 || depth > 3) return;
    const at = step.location ? `${step.location.file.split('/').pop()}:${step.location.line}` : '';
    console.log(`LAB ${'  '.repeat(depth)}+${((step.startTime.getTime() - this.t0) / 1000).toFixed(1)} ${(step.duration / 1000).toFixed(1)}s ${step.category} ${step.title.replace(/\s+/g, ' ').slice(0, 110)} ${at}`);
  }
  onTestEnd(test, result) { console.log(`LAB end +${((Date.now() - this.t0) / 1000).toFixed(1)} ${(result.duration / 1000).toFixed(1)}s ${test.location.file.split('/').pop()} ${test.title.slice(0, 80)}`); }
}
