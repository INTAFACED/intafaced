// Where the page says it stands, and a pause while the glass moves.
var r = json(http.get('http://127.0.0.1:3210/__at?find=' + encodeURIComponent(WHAT)).body);
output.at = r.x + ',' + r.y;
