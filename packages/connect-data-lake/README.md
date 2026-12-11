# @intafaced/connect-data-lake

Stage-1 in-process capture log for §27:762 / D-S-18. Capture only; it does not choose, provision or compose a time-series store.

A venue that is not connected is absent in the record, never an empty book: `bookLevelsFromCapture` returns `null` for absent and never synthesises `bids: []`. An adapter's real empty book is recorded as measured and empty.
