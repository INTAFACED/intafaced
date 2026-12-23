use crate::errors::Refusal;
use crate::partner::refuse;

pub fn refuse_fiat() -> Refusal {
    refuse(
        "bank.fiat_ramp_socket",
        "Fiat on/off ramp is socket.psp-partners — a bank/PSP partner and money-transmission permission, not inventable code. \
         Reuse a live svc-pay RailAdapter via PayFiatRampPort; do not invent APY, card BIN, or a bank-local PSP.",
    )
}
