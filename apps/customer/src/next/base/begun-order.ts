/** Whether somebody has written into an order that waits in a ticket of this page. It says only that, and nothing of the order: the front asks it before it leads a new account away from there. */
const places = new Set<string>();
export const begunOrder = {
  set: (place: string, is: boolean): void => void (is ? places.add(place) : places.delete(place)),
  any: (): boolean => places.size > 0,
};
