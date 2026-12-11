const LEG_SUFFIX = /^(.+):(tp|sl)$/;

export function ocoLegParent(id: string): string | null {
  const m = LEG_SUFFIX.exec(id);
  return m ? (m[1] as string) : null;
}

export function settlementOrderId(id: string): string {
  return ocoLegParent(id) ?? id;
}
