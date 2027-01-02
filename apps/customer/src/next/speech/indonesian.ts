/**
 * The shop in rupiah in Indonesian, in the words that tills there use: QRIS, Tunai, Kembalian, Uang pas, Pisah bayar, Refund, Selisih, Struk. Someone from
 * there can read it from top to bottom and put it right here. Only whoever reads Indonesian loads this file. Dollars aren't sold in it.
 */
import { dayAsSaid } from '../../shared/time.ts';
import type { SENTENCES } from './sentences.ts';
import { filled, type Sentence, type Speech } from './speech.ts';

/** What only the shop in dollars says. Everything else of a shop doesn't compile without its Indonesian. */
type InDollars =
  | 'Cashiers with a PIN, cash beside the codes, split bills and a day that closes. The dollars still land in your wallet.'
  | 'Corner Café'
  | 'Cashiers, cash and closing the day'
  | 'Phone and card'
  | '{what}, in dollars'
  | '{amount} that we wrote down as paid isn’t in the shop’s wallet any more. Receipt …{end}'
  | 'The incoming payments of the shop’s wallet can’t be read right now, so this can’t be checked. Keep the book open to retry automatically.'
  | 'Every cent matches what came to the shop’s wallet.'
  | 'Right to the cent'
  | 'closed, not paid'
  | 'This shop has no wallet yet. Its owner signs in on this page once, and then codes work.'
  | 'Take a payment of your own'
  | 'Something went back that isn’t whole cents. Receipt …{end}'
  | 'Alex'
  | 'Only what this shop’s till sold since the shop was opened. Links and earlier sales are not in this file.';
type Shared = Exclude<keyof (typeof SENTENCES)['shop'], InDollars>;

/** What the shop in rupiah says with the one in dollars. */
export const SHARED = {
  // Opening the shop, and who stands at it.
  'Your shop': 'Toko Anda',
  'You work here with an INTAFACED account of your own. Sign in or create one, then type your PIN.':
    'Anda bekerja di sini dengan akun INTAFACED sendiri. Masuk atau buat akun, lalu masukkan PIN.',
  'Opening your shop…': 'Membuka toko…',
  'Can’t read your shop right now. Keep this page open.': 'Data toko belum bisa dimuat. Biarkan halaman ini terbuka.',
  'Your shift has ended': 'Shift sudah berakhir',
  'Open your link again to go on. If it no longer works, ask the owner.':
    'Buka lagi link kasir Anda untuk lanjut. Kalau sudah tidak bisa, hubungi pemilik toko.',
  'Cash you took isn’t in the shop’s book yet. It goes in after your PIN.':
    'Ada uang tunai yang belum tercatat di laporan toko. Akan tercatat setelah Anda memasukkan PIN.',
  'Open your shop': 'Buka toko',
  'Shop name': 'Nama toko',
  'Customers read “{name}” before they pay.': 'Pelanggan melihat “{name}” sebelum membayar.',
  'Open the shop': 'Buka toko',
  'Working in somebody’s shop? Open the link they gave you.': 'Kasir di toko orang lain? Buka link yang diberikan pemilik toko.',
  'End my shift': 'Akhiri shift',
  Cashiers: 'Daftar kasir',
  Book: 'Laporan',
  Optional: 'Opsional',
  'Saving…': 'Menyimpan…',
  Save: 'Simpan',
  // A sale.
  'Paid in cash': 'Bayar tunai',
  'Split this bill': 'Pisah bayar',
  'Back to the bill · {amount} open': 'Kembali ke tagihan · sisa {amount}',
  'This sale isn’t in your newest ones.': 'Transaksi ini tidak ada di daftar terbaru.',
  'This was paid by phone just now. Hand the cash back.': 'QRIS baru saja dibayar. Kembalikan uang tunainya.',
  'Paid in cash instead': 'Ganti ke tunai',
  'This was paid by phone just now. If you have taken cash for it, hand it back.':
    'QRIS baru saja dibayar. Kalau uang tunai sudah diterima, kembalikan ke pelanggan.',
  '{amount} received': '{amount} diterima',
  '{amount} reversed': '{amount} dibatalkan',
  'The whole bill is paid: {amount}': 'Tagihan sudah lunas: {amount}',
  'The whole bill was paid: {amount}. {back} of it went back.': 'Sudah dibayar: {amount}. Di-refund {back}.',
  'Nobody can pay this code any more.': 'QRIS ini sudah tidak bisa dibayar.',
  'Refunds for this sale: cash only.': 'Refund untuk transaksi ini: hanya tunai.',
  'The last payment didn’t arrive. This code can be paid again.': 'Pembayaran terakhir tidak masuk. QRIS ini masih bisa dibayar lagi.',
  'This payment was reversed after it arrived. Check your account before you hand anything over.':
    'Pembayaran ini dibatalkan setelah masuk. Cek rekening Anda sebelum menyerahkan barang.',
  'Can’t check this sale right now. It may have been paid: don’t charge again.':
    'Status pembayaran belum bisa dicek. Mungkin sudah dibayar, jangan tagih lagi.',
  'Back to the bill': 'Kembali ke tagihan',
  'New sale': 'Transaksi baru',
  'Cancelling…': 'Membatalkan…',
  'Cancel this code': 'Batalkan QRIS ini',
  'cash, not in the book': 'tunai, belum masuk laporan',
  'cash, kept on this phone': 'tunai, menunggu masuk laporan',
  '{amount} given back in cash': 'refund tunai {amount}',
  cash: 'tunai',
  received: 'diterima',
  reversed: 'dibatalkan',
  'not paid yet': 'belum dibayar',
  'Newest today, by you': 'Terbaru hari ini, oleh Anda',
  'Today, by you': 'Hari ini, oleh Anda',
  'Couldn’t check just now. A new payment can be missing here.': 'Belum bisa dicek. Mungkin ada pembayaran baru yang belum muncul.',
  'Part of {amount}': 'Bagian dari {amount}',
  Sale: 'Penjualan',
  Cash: 'Tunai',
  'One code takes up to {amount}. Split the bill, or take cash.': 'Satu QRIS maksimal {amount}. Pisah bayar atau terima tunai.',
  // Giving back.
  '{amount} is on its way to the guest. Usually there within a minute.':
    'Refund {amount} sedang dikirim ke pelanggan. Biasanya sampai dalam satu menit.',
  '{amount} is on its way to the guest and takes longer than usual. It arrives by itself, so don’t give it back another way.':
    'Refund {amount} sedang dikirim ke pelanggan, lebih lama dari biasanya. Uangnya akan sampai sendiri, jadi jangan kembalikan tunai atau dengan cara lain.',
  'Giving back {amount}. No response yet, so don’t give it back another way.':
    'Refund {amount} sedang diproses. Belum ada konfirmasi, jadi jangan kembalikan tunai atau dengan cara lain.',
  'Give money back': 'Refund',
  'Give back': 'Jumlah refund',
  'Only {amount} of this sale can still go back.': 'Sisa yang bisa di-refund hanya {amount}.',
  'Giving back…': 'Memproses refund…',
  'Hold to give back {amount}': 'Tahan untuk refund {amount}',
  'Hold to give back': 'Tahan untuk refund',
  'Keep it': 'Batal refund',
  'This wasn’t given back. Nothing has moved.': 'Refund gagal. Tidak ada uang yang keluar.',
  'Given back': 'Sudah di-refund',
  'Ask for a refund': 'Minta refund',
  'Ask for {amount} back': 'Minta refund {amount}',
  'Asking…': 'Mengirim permintaan…',
  'Refund of {amount} asked for. Nothing has gone back yet.': 'Refund {amount} sudah diminta. Belum ada uang yang kembali.',
  'If the owner says yes, the refund leaves in a few minutes, once the payment is confirmed.':
    'Kalau pemilik setuju, refund dikirim dalam beberapa menit, setelah pembayaran dikonfirmasi.',
  'Refund of {amount} declined.': 'Refund {amount} ditolak.',
  'The refund wasn’t asked for. Nothing has moved.': 'Permintaan refund belum terkirim. Tidak ada uang yang keluar.',
  'Not asked yet. Press again: it is asked only once.': 'Belum terkirim. Tekan lagi: permintaan tidak akan dobel.',
  'Only the owner can give it back.': 'Hanya pemilik yang bisa refund.',
  'Only the owner can give this back.': 'Hanya pemilik yang bisa refund transaksi ini.',
  'You can give back up to {amount} of this sale now. Ask the owner for more.':
    'Saat ini Anda bisa refund transaksi ini sampai {amount}. Untuk lebih, minta ke pemilik.',
  'This was declined already. Nothing has moved.': 'Permintaan ini sudah ditolak. Tidak ada uang yang keluar.',
  '{amount} goes back to the guest. It leaves in a few minutes, once the payment is confirmed. Until then the owner can still cancel it.':
    'Refund {amount} untuk pelanggan dikirim dalam beberapa menit, setelah pembayaran dikonfirmasi. Sampai saat itu pemilik masih bisa membatalkannya.',
  '{amount} goes back to the guest. It’s sent from the owner’s app, which has to be open. The guest has it seconds later.':
    'Refund {amount} untuk pelanggan dikirim dari aplikasi pemilik, yang harus terbuka. Beberapa detik kemudian pelanggan menerimanya.',
  '{amount} went back to the card or wallet that paid. For a few more minutes the network could still undo it.':
    '{amount} sudah kembali ke kartu atau dompet yang membayar. Dalam beberapa menit ke depan jaringan masih bisa membatalkannya.',
  '{amount} back where it was paid from': '{amount} kembali ke asal pembayaran',
  'The owner is giving money of this sale back already.': 'Pemilik sudah memproses refund untuk transaksi ini.',
  'The owner has been asked already.': 'Pemilik sudah dimintai refund untuk transaksi ini.',
  '{who} asks to give {amount} back.': '{who} minta refund {amount}.',
  'Don’t give it back': 'Tolak',
  'Your no isn’t saved yet. Press again.': 'Penolakan belum tersimpan. Tekan lagi.',
  'refund asked for': 'minta refund',
  'asked by {who}': 'diminta {who}',
  Owner: 'Pemilik',
  // The book.
  'Day {n}, closed': 'Hari ke-{n}, sudah ditutup',
  'Since you last closed': 'Sejak terakhir ditutup',
  'Not closed yet': 'Belum ditutup',
  'The day stays open. This page checks again automatically.': 'Hari ini belum bisa ditutup. Halaman ini mengecek lagi otomatis.',
  'A refund of {amount} isn’t finished yet. You can close the day once it is.':
    'Refund {amount} belum selesai. Hari ini bisa ditutup setelah refund selesai.',
  'A refund isn’t finished yet, so this day stays open.': 'Ada refund yang belum selesai, jadi hari ini belum bisa ditutup.',
  'Nothing has come in since.': 'Belum ada pemasukan sejak itu.',
  '{amount} received. It counts once it’s confirmed.': '{amount} baru saja dibayar. Dihitung setelah terkonfirmasi.',
  '{amount} received and not confirmed yet. If you close before it is, it goes into the next day.':
    '{amount} baru saja dibayar dan belum terkonfirmasi. Kalau ditutup sekarang, jumlah ini masuk ke hari berikutnya.',
  'Closing…': 'Menutup…',
  'Close the day': 'Tutup hari ini',
  'Opening your book…': 'Membuka laporan…',
  'Can’t read your book right now. Keep this page open.': 'Laporan belum bisa dimuat. Biarkan halaman ini terbuka.',
  'Given back, last 7 days': 'Refund 7 hari terakhir',
  'closed by {who}': 'ditutup oleh {who}',
  'Closed days': 'Hari yang sudah ditutup',
  'Save day {n} as a file': 'Simpan laporan hari ke-{n}',
  'Day {n}': 'Hari ke-{n}',
  'Save this month': 'Simpan laporan bulan ini',
  'Save last month': 'Simpan laporan bulan lalu',
  // The drawer.
  'Count the drawer before the first cash of the day.': 'Hitung kas awal di laci sebelum menerima uang tunai pertama hari ini.',
  'Opening…': 'Membuka…',
  'Open the drawer': 'Simpan kas awal',
  'In cash': 'Tunai',
  'Customer gives': 'Uang diterima',
  Exact: 'Uang pas',
  '{amount} is still missing.': 'Masih kurang {amount}.',
  'Writing it down…': 'Mencatat…',
  'Cash received': 'Catat pembayaran tunai',
  'Change due': 'Kembalian',
  '{amount} in cash': '{amount} tunai',
  'This isn’t in the book.': 'Transaksi ini belum masuk laporan.',
  'Write it down again': 'Coba catat ulang',
  'Leave it out': 'Hapus transaksi ini',
  'Change from {amount}': 'Kembalian dari {amount}',
  'No answer from the shop’s book yet. It is saved here and recorded automatically, once.':
    'Sistem belum merespons. Transaksi tersimpan di perangkat ini dan akan masuk laporan otomatis, tidak dobel.',
  'End your shift': 'Akhiri shift',
  'Count the drawer, so that whatever happens after you isn’t yours.':
    'Hitung uang di laci, supaya selisih setelah ini bukan tanggung jawab Anda.',
  'That doesn’t match the book. Count once more, or leave it: the owner sees the difference.':
    'Jumlahnya tidak cocok dengan laporan. Hitung sekali lagi, atau lanjutkan: pemilik toko akan melihat selisihnya.',
  'Cash on this phone isn’t in the book yet. Your shift can end as soon as it is.':
    'Ada transaksi tunai di perangkat ini yang belum masuk laporan. Shift bisa diakhiri setelah semuanya tercatat.',
  'Ending…': 'Mengakhiri…',
  '{amount} is right, end my shift': '{amount} sudah benar, akhiri shift',
  'Count and end my shift': 'Simpan hitungan dan akhiri shift',
  'End it without counting': 'Akhiri tanpa menghitung',
  '{amount} missing': 'Kurang {amount}',
  '{amount} too much': 'Lebih {amount}',
  'you gave back {amount}': 'Anda refund {amount}',
  'you took {amount}': 'Anda terima {amount}',
  '{who} gave back {amount}': '{who} refund {amount}',
  '{who} took {amount}': '{who} terima {amount}',
  'nobody sold in cash': 'tidak ada penjualan tunai',
  'Opened {time} by you': 'Kas awal {time}, oleh Anda',
  'Opened {time} by {who}': 'Kas awal {time}, oleh {who}',
  '1 cash sale': '1 penjualan tunai',
  '{n} cash sales': '{n} penjualan tunai',
  'Cash given back': 'Refund tunai',
  'Counted differently': 'Selisih kas',
  'Left in the drawer': 'Kas akhir di laci',
  'Should be in the drawer': 'Seharusnya ada di laci',
  '{time}, you counted {amount}': '{time}, Anda hitung {amount}',
  '{time}, {who} counted {amount}': '{time}, {who} hitung {amount}',
  'Since {time}: {who}': 'Sejak {time}: {who}',
  'In the drawer now': 'Uang di laci sekarang',
  'Or another amount': 'Atau jumlah lain',
  'Counted in the drawer': 'Hasil hitung uang di laci',
  // One bill, several people.
  'Paid in full': 'Lunas',
  '{paid} paid · {open} open': 'Dibayar {paid} · sisa {open}',
  'Can’t check right now. A new payment can be missing here.': 'Belum bisa dicek. Mungkin ada pembayaran baru yang belum muncul.',
  waiting: 'menunggu',
  'Every part has a code. Press one to show it again.': 'Semua bagian sudah punya QRIS. Tekan salah satu untuk menampilkannya lagi.',
  'Next part': 'Bagian berikutnya',
  'First part': 'Bagian pertama',
  'The rest': 'Sisanya',
  All: 'Semua',
  'Only {amount} of this bill has no code yet.': 'Sisa tagihan yang belum punya QRIS hanya {amount}.',
  'This part': 'Bagian ini',
  // Cashiers.
  Name: 'Nama',
  Link: 'Lihat link',
  '6 to 8 digits': '6 sampai 8 angka',
  '{name} opens this link on their own phone, signs in with an INTAFACED account of their own, or creates one, and types the PIN you chose.':
    '{name} membuka link ini di HP sendiri, masuk dengan akun INTAFACED sendiri atau membuat akun baru, lalu memasukkan PIN dari Anda.',
  'Or scan it with the camera.': 'Atau scan dengan kamera HP.',
  'Removing…': 'Menghapus…',
  'Remove {name}': 'Hapus {name}',
  'All cashiers': 'Semua kasir',
  'They take payments and see their own sales. Nothing else in your account opens for them.':
    'Kasir bisa menerima pembayaran dan melihat penjualannya sendiri. Bagian lain dari akun Anda tidak bisa dibuka.',
  Manager: 'Manajer',
  'A manager also reads every sale, closes the day, removes cashiers and gives back what you allow.':
    'Manajer juga bisa melihat semua penjualan, menutup hari, menghapus kasir, dan memberi refund sesuai batas Anda.',
  'A manager also reads every sale, closes the day and removes cashiers.':
    'Manajer juga bisa melihat semua penjualan, menutup hari, dan menghapus kasir.',
  'Refunds by managers': 'Refund oleh manajer',
  'They give nothing back until you set both amounts.': 'Manajer belum bisa refund sampai Anda mengisi kedua jumlah ini.',
  '{used} of {most} given back in the last 24 hours.': '{used} dari {most} di-refund dalam 24 jam terakhir.',
  'At most for one sale': 'Maksimal per transaksi',
  'At most in 24 hours': 'Maksimal dalam 24 jam',
  'One sale can’t be more than the amount for 24 hours.': 'Batas per transaksi tidak boleh melebihi batas 24 jam.',
  'No refunds by managers': 'Manajer tidak boleh refund',
  'Make {name} a manager': 'Jadikan {name} manajer',
  'Make {name} a cashier': 'Jadikan {name} kasir',
  'Removed, they are out at once. Only the owner can add them again.':
    'Yang dihapus langsung tidak bisa masuk lagi. Hanya pemilik toko yang bisa menambahkannya lagi.',
  'Press a name to remove somebody.': 'Tekan nama untuk menghapus kasir.',
  'No cashiers.': 'Belum ada kasir.',
  'Adding…': 'Menambahkan…',
  'Add cashier': 'Tambah kasir',
  'Open the till': 'Buka kasir',
  'Type the PIN that the shop’s owner gave you. It lasts twelve hours on this phone.':
    'Masukkan PIN dari pemilik toko. Berlaku dua belas jam di perangkat ini.',
  // Why something didn't go.
  'Open the shop again for this account.': 'Buka toko lagi dengan akun ini.',
  'The drawer isn’t open. Open it first.': 'Kas awal belum diisi. Isi kas awal dulu.',
  'Give the shop its own name first. This one reads as ours.': 'Beri toko namanya sendiri dulu. Nama ini terbaca seperti milik kami.',
  'That is more than what is left of this bill.': 'Jumlahnya melebihi sisa tagihan.',
  'This sale can’t be written down like this.': 'Transaksi ini tidak bisa dicatat seperti ini.',
  'Your shift is over. Open your link again and type your PIN.': 'Shift sudah berakhir. Buka lagi link kasir dan masukkan PIN.',
  'Your account is frozen, so the shop stays as it is.': 'Akun Anda dibekukan, jadi data toko tidak bisa diubah.',
  'Not saved yet. Press again.': 'Belum tersimpan. Tekan lagi.',
  'Your account is frozen, so no new code opens.': 'Akun Anda dibekukan, jadi QRIS baru tidak bisa dibuat.',
  'No code yet. Press again: it stays one sale.': 'QRIS belum dibuat. Tekan lagi, tetap dihitung satu transaksi.',
  'Not cancelled yet, so it can still be paid. Press again.': 'Belum dibatalkan, jadi masih bisa dibayar. Tekan lagi.',
  'The drawer is open already.': 'Kas awal sudah diisi.',
  'Not open yet. Press again: it opens once.': 'Kas awal belum tersimpan. Tekan lagi, hanya tercatat satu kali.',
  'No response yet, and this browser can’t keep the sale. Press again: it stays one sale.':
    'Belum ada respons, dan transaksi tidak bisa disimpan di perangkat ini. Tekan lagi, tidak akan tercatat dobel.',
  'Cash went in or out while you counted. Count again.': 'Ada uang masuk atau keluar saat Anda menghitung. Hitung lagi.',
  'The drawer is closed already.': 'Laci sudah ditutup.',
  'Not counted yet. Press again: it counts once.': 'Hitungan belum tersimpan. Tekan lagi, hanya tercatat satu kali.',
  'The book can’t be read right now.': 'Laporan belum bisa dimuat.',
  'Count the cash in the drawer first.': 'Hitung dulu uang tunai di laci.',
  'Not closed yet. Press again: it stays one day.': 'Belum ditutup. Tekan lagi, tetap dihitung satu hari.',
  'The file can’t be made right now.': 'File belum bisa dibuat.',
  'Not removed yet, so they can still sell. Press again.': 'Kasir belum terhapus, jadi masih bisa berjualan. Tekan lagi.',
  'This PIN doesn’t fit this link. Ask the owner for both.': 'PIN tidak cocok dengan link ini. Minta link dan PIN ke pemilik toko.',
  'Too many wrong PINs. Try again later.': 'PIN salah terlalu sering. Coba lagi nanti.',
  'The till didn’t open. Press again.': 'Kasir belum terbuka. Tekan lagi.',
  'You’re still at the till. Press again.': 'Shift belum berakhir. Tekan lagi.',
  'The shop can’t be read right now.': 'Data toko belum bisa dimuat.',
  'Your account is frozen, so nothing goes back.': 'Akun Anda dibekukan, jadi refund tidak bisa dilakukan.',
  'No response yet. Press again: it goes back only once.': 'Belum ada respons. Tekan lagi, refund tidak akan dobel.',
  'Your account is frozen, so nobody new starts.': 'Akun Anda dibekukan, jadi kasir baru tidak bisa ditambah.',
  'Not added yet. Press again: it stays one cashier.': 'Belum ditambahkan. Tekan lagi, tetap satu kasir.',
  // The sound of the till.
  'Sound on': 'Suara aktif',
  'Sound off': 'Suara mati',
  'Till sound': 'Suara kasir',
  'Sound blocked. Tap to enable': 'Suara diblokir. Tekan untuk mengaktifkan',
  // The receipt for the guest.
  'Share receipt': 'Bagikan struk',
  'Receipt copied. Paste it into a message.': 'Struk tersalin. Tempel di pesan untuk pelanggan.',
  'The receipt couldn’t be shared.': 'Struk belum bisa dibagikan.',
  'RECEIPT FOR PAYMENT': 'STRUK PEMBAYARAN',
  'Total: {amount}': 'Total: {amount}',
  'Cash received: {amount}': 'Tunai: {amount}',
  'Change: {amount}': 'Kembalian: {amount}',
  'Given back: {amount}': 'Refund: {amount}',
  'Cashier: {name}': 'Kasir: {name}',
  'Receipt number: {number}': 'No. struk: {number}',
} as const satisfies Record<Shared, string>;

/** What the shop shares with the rest of the app. `sentences.test.ts` finds the ones that are missing. */
export const AROUND = {
  Back: 'Kembali',
  'Sign in': 'Masuk',
  Change: 'Ubah',
  Amount: 'Jumlah',
  'Making code…': 'Membuat QRIS…',
  'Show code': 'Tampilkan QRIS',
  'Show code for {amount}': 'Tampilkan QRIS {amount}',
  'Simulated money. Not a real payment.': 'Uang simulasi, bukan uang asli.',
  'Scan in Pay': 'Scan di Pay',
  'Copy link': 'Salin link',
  Copied: 'Tersalin',
  'Payment link': 'Link pembayaran',
  'Open the link to pay.': 'Buka link untuk membayar.',
  'Waiting for payment': 'Menunggu pembayaran',
  'Take another payment': 'Transaksi baru',
  Receipt: 'No. struk',
  'Back to the till': 'Kembali ke kasir',
  Fee: 'Biaya',
  Today: 'Hari ini',
  'Newest today': 'Terbaru hari ini',
  '1 sale': '1 penjualan',
  '{n} sales': '{n} penjualan',
  '{amount} given back': '{amount} di-refund',
  '{amount} going back': 'refund {amount} sedang diproses',
  'not confirmed yet': 'belum terkonfirmasi',
  'Not paid yet': 'Belum dibayar',
  'Somebody is paying this right now.': 'Pembayaran sedang diproses.',
  'For a few more minutes the network could still undo it.': 'Selama beberapa menit, pembayaran ini masih bisa batal.',
  'Payment refused. Nobody can pay this code before {time}. Cancel it and show a new one.':
    'Pembayaran ditolak. QRIS ini tidak bisa dibayar sebelum pukul {time}. Batalkan dan tampilkan yang baru.',
  'Keep holding until it is full': 'Tahan terus sampai penuh',
  'Not sent.': 'Belum terkirim.',
  'No confirmation yet. Check again in a moment.': 'Belum ada konfirmasi. Cek kembali sebentar lagi.',
} as const satisfies Partial<Record<Sentence, string>>;

/** What only the shop in rupiah says. The English on the left is the sentence of the screen, and Spanish comes with the whole app (`app/spanish/`). */
export const RUPIAH = {
  'Customers scan one QRIS code. You get rupiah.': 'Pelanggan scan satu QRIS. Anda terima rupiah.',
  'Customers scan one QRIS code. You get rupiah, without a fee.': 'Pelanggan scan satu QRIS. Anda terima rupiah, tanpa biaya.',
  'Rupiah can’t be taken here yet.': 'Pembayaran rupiah belum tersedia di sini.',
  'National shop number {number}': 'NMID {number}',
  Town: 'Kota',
  'A QRIS code takes plain letters, numbers and signs.': 'QRIS hanya menerima huruf, angka, dan tanda baca biasa.',
  'New guests': 'Pelanggan baru',
  'Note for yourself': 'Catatan untuk toko',
  Cancelled: 'Dibatalkan',
  cancelled: 'dibatalkan',
  'Pay with the INTAFACED app': 'Bayar dengan aplikasi INTAFACED',
  'Your customer opens Pay in the INTAFACED app and presses Scan. Other bank and wallet apps can’t pay this code. It can be paid once.':
    'Pelanggan buka Pay di aplikasi INTAFACED, lalu tekan Scan. Aplikasi bank dan dompet lain tidak bisa membayar kode ini. Hanya bisa dibayar satu kali.',
  'Copy code': 'Salin kode',
  '{what} in rupiah': '{what} dalam rupiah',
  'Use whole rupiah, without cents.': 'Masukkan nominal bulat, tanpa desimal.',
  'Right to the rupiah': 'Pas, tidak ada selisih',
  // The book.
  '{amount} of yours is at the payment partner. Nothing has been paid out.':
    'Uang Anda sebesar {amount} ada di penyedia pembayaran. Belum ada yang dicairkan.',
  'Your book shows {amount} in sales after refunds. Nothing has been paid out.':
    'Laporan menunjukkan penjualan {amount} setelah refund. Belum ada yang dicairkan.',
  'The payment partner isn’t responding, so this can’t be checked. Keep the book open to retry automatically.':
    'Penyedia pembayaran belum merespons, jadi belum bisa dicek. Biarkan laporan terbuka, nanti dicek lagi otomatis.',
  'Every rupiah matches the partner’s statement.': 'Semua cocok dengan laporan penyedia pembayaran.',
  Refund: 'Refund',
  'Only the partner shows this {amount} refund.': 'Refund {amount} ini hanya ada di laporan penyedia pembayaran.',
  'Only the partner shows this {amount} sale.': 'Penjualan {amount} ini hanya ada di laporan penyedia pembayaran.',
  'The partner hasn’t listed this {amount} refund.': 'Refund {amount} ini belum ada di laporan penyedia pembayaran.',
  'The partner hasn’t listed this {amount} sale.': 'Penjualan {amount} ini belum ada di laporan penyedia pembayaran.',
  'The partner shows {amount} less refunded.': 'Refund di laporan penyedia pembayaran kurang {amount}.',
  'The partner shows {amount} more refunded.': 'Refund di laporan penyedia pembayaran lebih {amount}.',
  Reversal: 'Pembatalan',
  'Reversed sales': 'Penjualan dibatalkan',
  'Given back or reversed, last 7 days': 'Refund dan pembatalan 7 hari terakhir',
  'Only the partner shows this {amount} reversal.': 'Pembatalan {amount} ini hanya ada di laporan penyedia pembayaran.',
  'The partner hasn’t listed this {amount} reversal.': 'Pembatalan {amount} ini belum ada di laporan penyedia pembayaran.',
  'The partner shows {amount} less reversed.': 'Pembatalan di laporan penyedia pembayaran kurang {amount}.',
  'The partner shows {amount} more reversed.': 'Pembatalan di laporan penyedia pembayaran lebih {amount}.',
  '{amount} is missing at the partner.': 'Laporan penyedia pembayaran kurang {amount} dari laporan Anda.',
  'The partner shows {amount} more than your book.': 'Laporan penyedia pembayaran lebih {amount} dari laporan Anda.',
  // New guests.
  'New guest · {amount}': 'Pelanggan baru · {amount}',
  'Given back, so it costs nothing': 'Sudah di-refund, jadi tanpa biaya',
  'Still owed, because it couldn’t be taken yet': 'Belum terpotong, pemotongan belum berhasil',
  'Taken on {day}': 'Dipotong {day}',
  'Will be taken on {day}': 'Akan dipotong {day}',
  'New guests pay, you give 10% of their first bill: half to them, half to us.':
    'Dari tagihan pertama pelanggan baru, 10% dipotong otomatis: setengah untuk pelanggan, setengah untuk kami.',
  'Taken after seven days. Nothing for regulars or a bill you give back.':
    'Dipotong setelah tujuh hari. Tidak berlaku untuk pelanggan lama atau tagihan yang di-refund.',
  'On, {hours}. {spent} of {most} used in the last seven days.': 'Aktif, {hours}. Terpakai {spent} dari {most} dalam tujuh hari terakhir.',
  'Stopped. What you promised to earlier new guests stays.': 'Dihentikan. Promo untuk pelanggan baru sebelumnya tetap berlaku.',
  'Stopping…': 'Menghentikan…',
  Stop: 'Hentikan',
  When: 'Waktu',
  'Quiet hours': 'Jam sepi',
  'All day': 'Sepanjang hari',
  'all day': 'sepanjang hari',
  '{from} to {to}, {zone}': '{from} sampai {to}, {zone}',
  'Jakarta time': 'WIB',
  'Bali time': 'WITA',
  'Papua time': 'WIT',
  From: 'Dari',
  To: 'Sampai',
  'At most in seven days': 'Maksimal dalam tujuh hari',
  'Use whole rupiah, at least {amount}.': 'Masukkan nominal bulat, minimal {amount}.',
  'Save changes': 'Simpan perubahan',
  'Switch on': 'Aktifkan',
  'Can’t read this right now. Keep this page open.': 'Belum bisa dimuat. Biarkan halaman ini terbuka.',
  'Your account is frozen, so this can’t be switched on.': 'Akun Anda dibekukan, jadi ini tidak bisa diaktifkan.',
  'Not stopped yet. Press again.': 'Belum dihentikan. Tekan lagi.',
  'This can’t be read right now.': 'Belum bisa dimuat.',
  // The receipt for the guest.
  'Paid with QRIS': 'Dibayar dengan QRIS',
  // What the shop's service words itself.
  'Open the drawer first. Cash goes back out of it.': 'Isi kas awal dulu. Uang refund diambil dari laci.',
  'By the book only {amount} lies in the drawer.': 'Menurut laporan, uang di laci hanya {amount}.',
  'This sale isn’t paid yet, so there is nothing to give back.': 'Transaksi ini belum dibayar, jadi tidak ada yang bisa di-refund.',
  'This payment was reversed. There is nothing to give back.': 'Pembayaran ini sudah dibatalkan. Tidak ada yang bisa dikembalikan.',
  'This is less than a cent. Give it back in cash.': 'Ini kurang dari satu sen. Kembalikan secara tunai.',
  'This sale can’t be given back here. Give the money back in cash.':
    'Transaksi ini tidak bisa di-refund di sini. Kembalikan uangnya secara tunai.',
  'This sale is older than seven days. It can’t be given back here.':
    'Transaksi ini sudah lebih dari tujuh hari, jadi tidak bisa di-refund di sini.',
  'This can’t be given back. Nothing has moved.': 'Refund tidak bisa dilakukan. Tidak ada uang yang keluar.',
  'Nothing has come in since you last closed.': 'Belum ada pemasukan sejak terakhir ditutup.',
  'Not every rupiah is explained yet, so this day stays open.': 'Masih ada selisih yang belum jelas, jadi hari ini belum bisa ditutup.',
  'One file has at most 20,000 lines. Take single days.': 'Satu file maksimal 20.000 baris. Simpan per hari saja.',
  'Too many wrong PINs. Try again in {n} min.': 'PIN salah terlalu sering. Coba lagi dalam {n} menit.',
  // The book as a file.
  Date: 'Tanggal',
  'Time ({zone})': 'Jam ({zone})',
  Number: 'Nomor',
  What: 'Jenis',
  Note: 'Catatan',
  Cashier: 'Kasir',
  'Gross, {money}': 'Penjualan kotor, {money}',
  'Fee, {money}': 'Biaya, {money}',
  'Given back, {money}': 'Refund, {money}',
  'New guests, {money}': 'Pelanggan baru, {money}',
  'Reversed, {money}': 'Dibatalkan, {money}',
  'Net, {money}': 'Penjualan bersih, {money}',
  'Cash in the drawer, {money}': 'Tunai di laci, {money}',
  'At the partner on': 'Tanggal di penyedia pembayaran',
  'At the partner at': 'Jam di penyedia pembayaran',
  'Given back from': 'Refund dari',
  'Closed day': 'Tutup hari ke',
  'Cash missing': 'Kas kurang',
  'Cash too much': 'Kas lebih',
  'New guest': 'Pelanggan baru',
  'Cash sale': 'Penjualan tunai',
  'Reversed sale': 'Penjualan dibatalkan',
  'Refund asked by': 'Refund diminta oleh',
  'still open': 'belum ditutup',
  Total: 'Total',
} as const;
const ALL: Readonly<Record<string, string | undefined>> = { ...SHARED, ...AROUND, ...RUPIAH },
  GAPPED = Object.keys(ALL)
    .filter((english) => english.includes('{'))
    .map((english) => ({
      english,
      names: [...english.matchAll(/\{(\w+)\}/g)].map(([, name]) => name!),
      test: new RegExp(`^${english.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{\w+\}/g, '(.+)')}$`, 'u'),
    }));
/** "Rp 45,000" is "Rp 45.000": a dot stands between thousands there, and a comma before cents, which no rupiah has. */
const inRupiah = (shown: string): string => shown.replace(/Rp −?[\d,]+/g, (sum) => sum.replaceAll(',', '.'));

/** What the service words itself comes as a whole sentence, with its sum in it. */
function heard(words: string): string | undefined {
  const same = ALL[words];
  if (same !== undefined) return same;
  for (const { english, names, test } of GAPPED) {
    const [, ...by] = test.exec(words) ?? [];
    if (by.length) return filled(ALL[english]!, Object.fromEntries(names.map((name, i) => [name, inRupiah(by[i]!)])));
  }
  return undefined;
}
export const INDONESIAN: Speech = {
  lang: 'id',
  // What isn't on the list stays English, whole.
  say: (words, ...[by]) => filled(ALL[words] ?? words, by),
  money: (shown) => shown,
  rupiah: inRupiah,
  date: (shown, at, weekday = false) =>
    /[a-z]/i.test(shown)
      ? dayAsSaid(at, 'id-ID', { ...(weekday ? { weekday: 'short' } : {}), ...(/\d{4}$/.test(shown) ? { year: 'numeric' } : {}) }, 'device')
      : shown,
  no: (_, words) => heard(words) ?? words,
  heard: (words, otherwise) => heard(words) ?? (otherwise && ALL[otherwise]) ?? words,
};
