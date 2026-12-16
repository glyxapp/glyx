// The host's messages in Vietnamese (src/i18n.js hostText): what the Rust host writes and Glyx
// shows to the user, by the English text of one string literal of src-tauri/src or
// src-tauri/crates/sync-server/src. A `{name}` part stands for a placeholder of the Rust format
// and matches any text; the same `{name}` in the Vietnamese gets that text.
export default {
  // backup.rs
  "This is not a Glyx data file.": "Đây không phải file dữ liệu Glyx.",
  "This data file was made by a newer Glyx. Update Glyx to import it.": "File dữ liệu này được tạo bởi một bản Glyx mới hơn. Hãy cập nhật Glyx để nhập nó.",
  "This data file holds nothing to import.": "File dữ liệu này không có gì để nhập.",
  "Cannot delete {path}: {e}": "Không xoá được {path}: {e}",
  // backup.rs, sealed.rs, settings/patch.rs, settings/table.rs
  "Cannot write {path}: {e}": "Không ghi được {path}: {e}",
  // settings/mod.rs, settings/patch.rs, settings/table.rs, import/mod.rs
  "Cannot read {path}: {e}": "Không đọc được {path}: {e}",

  // locations.rs
  ["The config folder {path} is not available, so Glyx shows the default folder and saves no change to the dashboard "
    + "until it is back; restart Glyx once it is."]:
    "Thư mục cấu hình {path} hiện không truy cập được, nên Glyx hiện thư mục mặc định và không lưu thay đổi nào của dashboard "
    + "cho tới khi nó trở lại; khi đó hãy khởi động lại Glyx.",
  "Settings are not saved: your config folder {path} is not available. Restart Glyx once it is back.":
    "Cài đặt không được lưu: thư mục cấu hình {path} của bạn hiện không truy cập được. Hãy khởi động lại Glyx khi nó trở lại.",
  "The copy in {path} could not be written to the disk: {e}": "Bản chép trong {path} không ghi được xuống đĩa: {e}",
  ["The data folder {path} is not available, so Glyx runs read-only and keeps nothing widgets save. "
    + "Retry once it is back, or use the default folder (Settings › Data & backups)."]:
    "Thư mục dữ liệu {path} không truy cập được, nên Glyx chạy ở chế độ chỉ đọc và không giữ lại gì widget lưu. "
    + "Hãy thử lại khi nó trở lại, hoặc dùng thư mục mặc định (Cài đặt › Dữ liệu & sao lưu).",
  "Settings are not saved: Glyx cannot read location.json, so it does not know which glyx.yml is yours. {why}":
    "Cài đặt không được lưu: Glyx không đọc được location.json, nên không biết glyx.yml nào là của bạn. {why}",
  "{e}. Glyx shows the default folder {path} read-only until it can be read; fix or remove the file, then restart Glyx.":
    "{e}. Glyx hiện thư mục mặc định {path} ở chế độ chỉ đọc cho tới khi đọc được file đó; hãy sửa hoặc xoá file, rồi khởi động lại Glyx.",
  "{path} cannot be read ({e})": "Không đọc được {path} ({e})",
  "Choose a full folder path.": "Hãy chọn đường dẫn đầy đủ của thư mục.",
  "Choose a folder outside the one being moved.": "Hãy chọn một thư mục nằm ngoài thư mục đang được chuyển.",
  "Cannot use {path}: {e}": "Không dùng được {path}: {e}",
  "Glyx cannot write to {path}.": "Glyx không ghi được vào {path}.",
  "Copying {name} failed: {e}": "Không chép được {name}: {e}",
  // locations.rs, settings/data.rs
  "Cannot save the new location: {e}": "Không lưu được vị trí mới: {e}",

  // mirror.rs
  "Choose a folder outside Glyx's own backup folder.": "Hãy chọn một thư mục nằm ngoài thư mục sao lưu của chính Glyx.",

  // packs.rs
  "Cannot install the pack: {e}": "Không cài được gói: {e}",
  "A widget uses this pack: change its options first.": "Một widget đang dùng gói này: hãy đổi tuỳ chọn của widget đó trước.",
  "This pack is downloading: remove it once that is done.": "Gói này đang được tải: hãy gỡ nó khi tải xong.",
  "Cannot remove {id}: {e}": "Không gỡ được {id}: {e}",

  // sealed.rs
  "Cannot read {path}.": "Không đọc được {path}.",
  "This is not a file sealed by Glyx.": "Đây không phải file do Glyx niêm.",
  "There are no accounts to back up.": "Không có tài khoản nào để sao lưu.",

  // settings/data.rs
  "That is the row itself. Pick another row, or a new name.": "Đó chính là dòng này. Hãy chọn dòng khác, hoặc một tên mới.",
  "That name is too long. Pick a shorter one.": "Tên đó quá dài. Hãy chọn tên ngắn hơn.",
  "Imported data is waiting for a widget to open one of these rows. Open a widget that shows each of them once, then merge again.":
    "Dữ liệu đã nhập đang chờ một widget mở một trong các dòng này. Hãy mở widget hiện từng dòng một lần, rồi gộp lại.",
  "These rows were saved by different versions of the widget. Open a widget that shows each of them once, then merge again.":
    "Các dòng này được lưu bởi các phiên bản khác nhau của widget. Hãy mở widget hiện từng dòng một lần, rồi gộp lại.",
  "Both rows hold a value of their own, and only one can stay. Delete the one you do not need instead.":
    "Cả hai dòng đều có giá trị riêng, và chỉ giữ được một. Hãy xoá dòng bạn không cần thay vì gộp.",
  "The rows changed while merging; nothing was deleted. Try again.": "Các dòng đã thay đổi trong lúc gộp; chưa xoá gì. Hãy thử lại.",
  "That folder already has Glyx files.": "Thư mục đó đã có file của Glyx.",
  "The data folder is moving, so nothing widgets save now is kept; Glyx restarts in a moment.":
    "Thư mục dữ liệu đang được chuyển, nên những gì widget lưu lúc này không được giữ lại; Glyx sẽ khởi động lại trong giây lát.",
  "{path} is still not available.": "{path} vẫn chưa truy cập được.",
  "Glyx is putting back the data from before the upgrade, and restarts in a moment.":
    "Glyx đang lấy lại dữ liệu từ trước khi nâng cấp, và sẽ khởi động lại trong giây lát.",
  "Cannot put back {name}: {e}": "Không lấy lại được {name}: {e}",

  // settings/mod.rs
  "A widget with the id \"{id}\" is on the dashboard": "Đã có một widget với id \"{id}\" trên dashboard",
  "Cannot save {field} in Credential Manager: {e}": "Không lưu được {field} vào Credential Manager: {e}",

  // settings/patch.rs
  "glyx.yml changed on disk while it was being saved; reload and try again": "glyx.yml đã thay đổi trên ổ đĩa trong lúc đang lưu; hãy tải lại rồi thử lại",
  "glyx.yml changed on disk since Settings opened it; reload and try again": "glyx.yml đã thay đổi trên ổ đĩa từ khi Cài đặt mở nó; hãy tải lại rồi thử lại",
  "glyx.yml changed on disk since the import was shown": "glyx.yml đã thay đổi trên ổ đĩa từ khi phần nhập được hiện ra",
  "Saving from Settings removes the comments in glyx.yml": "Lưu từ Cài đặt sẽ xoá các chú thích trong glyx.yml",

  // settings/table.rs
  "This widget is not installed: its table can be read and saved as CSV, not changed.":
    "Widget này chưa được cài: bảng của nó chỉ xem và lưu thành CSV được, không sửa được.",
  "That file is larger than 8 MB.": "File đó lớn hơn 8 MB.",

  // state.rs
  "Cannot create config: {e}": "Không tạo được cấu hình: {e}",
  "Needs setup, fill in: {fields}": "Cần thiết lập, hãy điền: {fields}",

  // updater.rs
  "An update check or install is already running": "Đang kiểm tra hoặc cài bản cập nhật rồi",
  "Glyx is up to date": "Glyx đã là bản mới nhất",

  // svc/storage/mod.rs
  "This data was made by a newer version of the plugin.": "Dữ liệu này được tạo bởi một phiên bản mới hơn của plugin.",
  ["This data was saved by a newer version of Glyx, so this version only reads it. "
    + "Update Glyx, or put back the copy from before the upgrade (Settings › Data & backups)."]:
    "Dữ liệu này được lưu bởi một phiên bản Glyx mới hơn, nên phiên bản này chỉ đọc nó. "
    + "Hãy cập nhật Glyx, hoặc lấy lại bản từ trước khi nâng cấp (Cài đặt › Dữ liệu & sao lưu).",
  "Glyx cannot read this saved data right now ({why}), so it is not changed and nothing in it is lost. Try again in a moment.":
    "Lúc này Glyx không đọc được dữ liệu đã lưu này ({why}), nên nó không bị thay đổi và không mất gì. Hãy thử lại sau giây lát.",

  // import/mod.rs
  ["This is a file of Glyx data, which Glyx does not import from a link. "
    + "Save the file, then open it from Settings › Data & backups › Import…."]:
    "Đây là file dữ liệu Glyx, mà Glyx không nhập từ một liên kết. Hãy lưu file, rồi mở nó từ Cài đặt › Dữ liệu & sao lưu › Nhập….",
  ["This is a backup of your widget data, made with a config backup. "
    + "Restore that config backup in Settings › Data & backups › Backups › Config, and choose Config and data."]:
    "Đây là bản sao lưu dữ liệu widget của bạn, tạo cùng một bản sao lưu cấu hình. "
    + "Hãy khôi phục bản sao lưu cấu hình đó ở Cài đặt › Dữ liệu & sao lưu › Bản sao lưu › Cấu hình, và chọn Cấu hình và dữ liệu.",
  "This is a file of your Glyx data; import it from Settings › Data & backups › Import….":
    "Đây là file dữ liệu Glyx của bạn; hãy nhập nó từ Cài đặt › Dữ liệu & sao lưu › Nhập….",
  "This file is in a format Glyx does not know (\"{f}\"). Update Glyx to import it.":
    "File này ở định dạng Glyx không biết (\"{f}\"). Hãy cập nhật Glyx để nhập nó.",
  "This file is in a format Glyx does not know.": "File này ở định dạng Glyx không biết.",
  "This is not a valid Glyx link.": "Đây không phải liên kết Glyx hợp lệ.",
  "Unsupported glyx:// link. Update Glyx to open it.": "Glyx chưa hỗ trợ liên kết glyx:// này. Hãy cập nhật Glyx để mở nó.",
  "The link contains nothing to import.": "Liên kết không có gì để nhập.",
  "The link contains nothing to add.": "Liên kết không có gì để thêm.",
  "The link is damaged (its sha256 is not a SHA-256).": "Liên kết bị hỏng (sha256 của nó không phải mã SHA-256).",
  ["The downloaded package is not the one the link names (its SHA-256 differs). "
    + "It may have been changed since it was listed; nothing was installed."]:
    "Plugin đã tải không phải plugin mà liên kết ghi (SHA-256 của nó khác). Có thể nó đã bị thay đổi từ khi được liệt kê; chưa cài gì.",
  "The link is damaged (not valid base64url).": "Liên kết bị hỏng (không phải base64url hợp lệ).",
  "The link is damaged (cannot decompress).": "Liên kết bị hỏng (không giải nén được).",
  "The content of the link is larger than 512 KB.": "Nội dung của liên kết lớn hơn 512 KB.",
  "The link has an invalid download address.": "Liên kết có địa chỉ tải không hợp lệ.",
  "Glyx only downloads imports over HTTPS from public sites.": "Glyx chỉ tải nội dung nhập qua HTTPS từ các trang công khai.",
  "Cannot download from {host}: {e}": "Không tải được từ {host}: {e}",
  "{host} answered {status} for this download.": "{host} trả lời {status} cho lần tải này.",
  "Download from {host} failed: {e}": "Tải từ {host} không thành công: {e}",
  "The download is larger than {kb} KB.": "Nội dung tải lớn hơn {kb} KB.",
  "This Glyx data file is damaged: it is not text.": "File dữ liệu Glyx này bị hỏng: nó không phải văn bản.",
  "This Glyx data file is damaged ({e}). It may have been cut short while it was copied, or changed by hand.":
    "File dữ liệu Glyx này bị hỏng ({e}). Có thể nó bị cắt cụt khi được chép, hoặc bị sửa tay.",
  "This is not a Glyx template: it has no pages. Importing it would remove every page of your dashboard.":
    "Đây không phải mẫu Glyx: nó không có trang nào. Nhập nó sẽ xoá mọi trang trên dashboard của bạn.",
  "This is not a Glyx template: it has no pages.": "Đây không phải mẫu Glyx: nó không có trang nào.",
  "This template has no pages to add.": "Mẫu này không có trang nào để thêm.",
  "The file is not text.": "File không phải văn bản.",
  "The file is larger than 512 KB.": "File lớn hơn 512 KB.",
  "The file is larger than {mb} MB.": "File lớn hơn {mb} MB.",
  ["This import reads an environment variable of your PC ({first}). "
    + "Glyx does not import those; enter the value in the widget's settings instead."]:
    "Nội dung nhập này đọc một biến môi trường của PC ({first}). Glyx không nhập những thứ đó; hãy điền giá trị trong cài đặt của widget.",
  "This widget reads an environment variable of your PC ({first}). Glyx does not import those.":
    "Widget này đọc một biến môi trường của PC ({first}). Glyx không nhập những thứ đó.",
  "Its moments of the day are left out: you have your own.": "Các khoảnh khắc trong ngày của mẫu được bỏ qua: bạn đã có của riêng mình.",
  "The package contains a name Windows cannot keep as it is: {path}": "Plugin có một tên mà Windows không giữ nguyên được: {path}",
  "The package contains two files that would be the same file on Windows: {path}": "Plugin có hai file sẽ thành cùng một file trên Windows: {path}",
  "The package has no manifest.json.": "Plugin không có manifest.json.",
  "The glyx.* names are reserved for the widgets built into Glyx.": "Các tên glyx.* được dành cho widget có sẵn trong Glyx.",
  "This package needs Glyx API {api}; this Glyx supports {supported}. Update Glyx to install it.":
    "Plugin này cần Glyx API {api}; bản Glyx này hỗ trợ {supported}. Hãy cập nhật Glyx để cài nó.",
  "The package is missing its page {missing}.": "Plugin thiếu trang {missing} của nó.",
  "The skin {id} cannot be used: {e}.": "Không dùng được skin {id}: {e}.",
  "Connect to {hosts}": "Kết nối tới {hosts}",
  "Connect to the addresses you enter in its settings": "Kết nối tới các địa chỉ bạn nhập trong cài đặt của nó",
  "Reach devices on your local network": "Truy cập các thiết bị trong mạng nội bộ của bạn",
  "See the names of nearby devices on your local network": "Xem tên các máy gần đây trong mạng nội bộ",
  "Message itself on devices you paired": "Nhắn tin với chính nó trên máy bạn đã ghép đôi",
  "Send files you pick to other devices, and see files you received": "Gửi tệp bạn chọn tới máy khác, và xem tệp bạn đã nhận",
  "Show images from any website": "Hiện hình ảnh từ bất kỳ trang web nào",
  "Show images from {hosts}": "Hiện hình ảnh từ {hosts}",
  "Keep its own data on this PC": "Giữ dữ liệu riêng của nó trên PC này",
  "Read CPU, memory and disk usage": "Đọc mức dùng CPU, bộ nhớ và ổ đĩa",
  "Count the keys you press and words you type in any app (not which keys)": "Đếm số phím bạn bấm và số từ bạn gõ trong mọi ứng dụng (không biết là phím nào)",
  "Show notifications": "Hiện thông báo",
  "Show text in the tray icon and pills": "Hiện chữ trên biểu tượng khay hệ thống và các pill",
  "Put text on the clipboard": "Đặt chữ vào clipboard",
  "See what is playing in any app, and play, pause or skip it": "Xem những gì đang phát trong mọi ứng dụng, và phát, tạm dừng hoặc bỏ qua nó",
  "Read your usage of {services}": "Đọc mức sử dụng {services} của bạn",
  "Play YouTube videos you choose (YouTube sees what is played)": "Phát video YouTube bạn chọn (YouTube thấy những gì được phát)",
  "See where your pointer is while it shows": "Biết vị trí con trỏ chuột khi widget đang hiện",
  "Read what the widgets and apps you allow in Settings › Assistant share: their summaries, and the full text of notes you mark":
    "Đọc những gì các widget và app bạn cho phép trong Cài đặt › Trợ lý chia sẻ: bản tóm tắt của chúng, và toàn bộ nội dung các ghi chú bạn đánh dấu",
  "Installing widgets from outside Glyx needs Glyx Advanced.": "Cài widget từ bên ngoài Glyx cần Glyx Advanced.",
  "This is an older version ({version}) than the one installed ({installed}).": "Đây là phiên bản cũ hơn ({version}) bản đã cài ({installed}).",
  "Glyx imports .yml, .json and .zip files.": "Glyx nhập các file .yml, .json và .zip.",
  "Adding this to glyx.yml removes the comments in it": "Thêm mục này vào glyx.yml sẽ xoá các chú thích trong đó",
  "Another import arrived in the meantime; review that one instead.": "Trong lúc đó có một nội dung nhập khác tới; hãy xem nội dung đó.",
  "There is nothing to import.": "Không có gì để nhập.",
  "That page no longer exists.": "Trang đó không còn nữa.",
  "Cannot install {id}: {e}": "Không cài được {id}: {e}",
  "This is not installed.": "Mục này chưa được cài.",
  "This widget comes with Glyx and cannot be uninstalled.": "Widget này có sẵn trong Glyx và không gỡ cài đặt được.",
  "Cannot uninstall {plugin}: {e}": "Không gỡ cài đặt được {plugin}: {e}",
  "Not a Glyx link.": "Không phải liên kết Glyx.",
  "What was downloaded for the widget is not text.": "Nội dung tải về cho widget không phải văn bản.",
  "This setup is for the widget \"{widget}\", not \"{p}\".": "Thiết lập này dành cho widget \"{widget}\", không phải \"{p}\".",

  // import/diff.rs (and import/mod.rs)
  "The widget \"{plugin}\" is not installed; it will show an error until it is.": "Widget \"{plugin}\" chưa được cài; nó sẽ báo lỗi cho tới khi được cài.",
  "Reaches your local network: {u}": "Truy cập mạng nội bộ của bạn: {u}",
  "What its pet may read is left out: choose that yourself in Settings › Pet.":
    "Những gì thú cưng của mẫu được đọc đã được bỏ qua: hãy tự chọn ở Cài đặt › Thú cưng.",
  "What its assistant may read is left out: choose that yourself in Settings › Assistant.":
    "Những gì trợ lý của mẫu được đọc đã được bỏ qua: hãy tự chọn ở Cài đặt › Trợ lý.",

  // sync_cmd.rs
  "Windows Hello did not confirm it: {why}.": "Windows Hello không xác nhận: {why}.",

  // svc/sync/service.rs
  "Choose the folder to sync through.": "Hãy chọn thư mục để đồng bộ qua.",
  "Give the folder's full path (C:\\…, or \\\\server\\share\\…).": "Hãy nhập đường dẫn đầy đủ của thư mục (C:\\…, hoặc \\\\server\\share\\…).",
  "The sync server is full ({e}). Your changes wait on this computer.": "Máy chủ đồng bộ đã đầy ({e}). Các thay đổi của bạn chờ ở máy này.",
  "This computer's sync keys are missing. Join the group again with an invite, your account or the recovery key.":
    "Máy này không còn khoá đồng bộ. Hãy vào lại nhóm bằng mã mời, tài khoản của bạn hoặc khoá khôi phục.",
  "This computer's sync keys could not be kept in Credential Manager: {e}": "Không giữ được khoá đồng bộ của máy này trong Credential Manager: {e}",
  "This computer syncs already. Leave the group first.": "Máy này đang đồng bộ rồi. Hãy rời nhóm trước.",
  "A folder's group is joined with its code or an invite.": "Nhóm trong thư mục thì vào bằng mã của nhóm hoặc mã mời.",
  "This computer does not sync.": "Máy này không đồng bộ.",
  "Type the password you have now, or the recovery key.": "Hãy nhập mật khẩu hiện tại, hoặc khoá khôi phục.",
  "{n} block(s) from the server did not open and were left alone.": "{n} khối từ máy chủ không mở được và được để nguyên.",
  ["{n} change(s) from another computer could not be saved here (a full store, or a data folder that takes no writes). "
    + "They are tried again."]:
    "{n} thay đổi từ máy khác không lưu được ở đây (kho đã đầy, hoặc thư mục dữ liệu không ghi được). Glyx sẽ thử lại.",
  ["This computer lacks the group's newest key, so it cannot read what the others write now. "
    + "Leave and join again with a new invite, your account or the recovery key."]:
    "Máy này thiếu khoá mới nhất của nhóm, nên không đọc được những gì các máy khác ghi lúc này. "
    + "Hãy rời nhóm rồi vào lại bằng mã mời mới, tài khoản của bạn hoặc khoá khôi phục.",
  ["This computer was removed from the group by another computer, which asked it to erase what it synced: "
    + "that data, its data backups and what it kept of the others' are gone from it. It no longer syncs."]:
    "Máy này đã bị một máy khác gỡ khỏi nhóm, và được yêu cầu xoá những gì nó đã đồng bộ: dữ liệu đó, "
    + "các bản sao lưu dữ liệu của nó và những gì nó giữ của các máy khác đã bị xoá khỏi máy. Máy không còn đồng bộ.",
  "This computer was removed from the group by another computer. Its data stays here; it no longer syncs.":
    "Máy này đã bị một máy khác gỡ khỏi nhóm. Dữ liệu của máy vẫn ở đây; máy không còn đồng bộ.",
  // svc/sync/service.rs, svc/sync/client.rs, svc/sync/folder/member.rs
  "The sync server cannot be reached ({e}).": "Không kết nối được máy chủ đồng bộ ({e}).",
  "This computer was removed from the group.": "Máy này đã bị gỡ khỏi nhóm.",

  // svc/sync/service/spaces.rs
  "Give the space a name of 1 to 40 characters.": "Hãy đặt cho không gian một tên dài từ 1 tới 40 ký tự.",

  // svc/sync/who.rs
  "A group on a server has no group's code.": "Nhóm trên máy chủ không có mã của nhóm.",
  "A group kept in a folder has no account and no password: a computer comes in by the group's code or an invite.":
    "Nhóm giữ trong thư mục không có tài khoản và mật khẩu: một máy vào nhóm bằng mã của nhóm hoặc mã mời.",

  // svc/sync/crypto.rs
  "This account's password is stretched in a way this Glyx does not know. Update Glyx.":
    "Mật khẩu của tài khoản này được kéo giãn theo một cách mà bản Glyx này không biết. Hãy cập nhật Glyx.",
  "This server asks for a weaker stretching of the password than Glyx allows. It is not safe to sign in to it.":
    "Máy chủ này yêu cầu kéo giãn mật khẩu yếu hơn mức Glyx cho phép. Đăng nhập vào đó không an toàn.",
  "The account's salt is damaged.": "Salt của tài khoản bị hỏng.",

  // svc/sync/client.rs
  "Too many wrong passwords were tried for this login lately. Try again in a second.":
    "Gần đây có quá nhiều lần nhập sai mật khẩu cho tên đăng nhập này. Hãy thử lại sau một giây.",
  "Too many wrong passwords were tried for this login lately. Try again in {secs} seconds.":
    "Gần đây có quá nhiều lần nhập sai mật khẩu cho tên đăng nhập này. Hãy thử lại sau {secs} giây.",
  "The sync server is full: {e}. Your changes wait on this computer.": "Máy chủ đồng bộ đã đầy: {e}. Các thay đổi của bạn chờ ở máy này.",
  "the server answered {status}": "máy chủ trả lời {status}",
  "Type the address of a sync server.": "Hãy nhập địa chỉ của một máy chủ đồng bộ.",
  "A sync server on the Internet is reached by https. Plain http is for this computer and your own network.":
    "Máy chủ đồng bộ trên Internet được kết nối qua https. http thường chỉ dùng cho máy này và mạng của riêng bạn.",
  "{typed} is not an address.": "{typed} không phải một địa chỉ.",
  "{server} is not a Glyx sync server.": "{server} không phải máy chủ đồng bộ Glyx.",
  "The password needs at least 8 characters.": "Mật khẩu cần ít nhất 8 ký tự.",
  "The login or the password is not right.": "Tên đăng nhập hoặc mật khẩu không đúng.",
  "The account's password costs are damaged.": "Thông số mật khẩu của tài khoản bị hỏng.",
  "The server gave no root key.": "Máy chủ không trả về khoá gốc.",
  "The group's keys on this server are not ones a computer of the group made. Do not sync through this server.":
    "Khoá của nhóm trên máy chủ này không phải do một máy trong nhóm tạo. Đừng đồng bộ qua máy chủ này.",
  "Nothing to open the group's keys with.": "Không có gì để mở khoá của nhóm.",
  "That is not an invite code. Check it for a mistyped character.": "Đó không phải mã mời. Hãy kiểm tra xem có gõ nhầm ký tự nào không.",
  "No invite with that code waits on this server: it was used, it ran out, or it is another server's.":
    "Không có mã mời nào như vậy đang chờ trên máy chủ này: mã đã được dùng, đã hết hạn, hoặc là của máy chủ khác.",
  "The invite does not open with that code.": "Không mở được mã mời bằng mã đó.",
  "The invite is damaged.": "Mã mời bị hỏng.",
  "The invite names no group.": "Mã mời không ghi nhóm nào.",
  "That is not a recovery key. Check it for a mistyped character.": "Đó không phải khoá khôi phục. Hãy kiểm tra xem có gõ nhầm ký tự nào không.",
  "No group on this server has that recovery key.": "Không có nhóm nào trên máy chủ này có khoá khôi phục đó.",
  "The recovery key does not open the group.": "Khoá khôi phục không mở được nhóm.",
  "The server named no group.": "Máy chủ không ghi nhóm nào.",
  "This account does not sync anything yet. On the computer that has your data, choose Start a new group, then With an account, and sign in with it.":
    "Tài khoản này chưa đồng bộ gì. Trên máy có dữ liệu của bạn, chọn Start a new group, rồi With an account, và đăng nhập bằng tài khoản này.",
  "The account's key does not open with that password.": "Khoá của tài khoản không mở được bằng mật khẩu đó.",
  "That recovery key is another group's.": "Khoá khôi phục đó là của nhóm khác.",
  "This group has no account.": "Nhóm này không có tài khoản.",
  "The group's keys keep changing; try again in a moment.": "Khoá của nhóm liên tục thay đổi; hãy thử lại sau giây lát.",
  "To take this computer out, leave the group on it.": "Để đưa máy này ra khỏi nhóm, hãy rời nhóm trên chính máy này.",
  "This computer has no key of the space.": "Máy này không có khoá của không gian.",

  // svc/sync/client/account.rs
  "Type the 6-digit code your authenticator app shows for this account, or one of your backup codes.":
    "Hãy nhập mã 6 chữ số mà ứng dụng xác thực hiện cho tài khoản này, hoặc một mã dự phòng của bạn.",
  "A code was sent to the account's email. Type it here.": "Một mã đã được gửi tới email của tài khoản. Hãy nhập mã ở đây.",
  "That code is not right, or it was used already.": "Mã đó không đúng, hoặc đã được dùng rồi.",
  "Type the account's password again.": "Hãy nhập lại mật khẩu của tài khoản.",
  "Set it up again: it took more than ten minutes.": "Hãy thiết lập lại: việc này đã quá mười phút.",
  "No code is waiting. Ask for a new one.": "Không có mã nào đang chờ. Hãy yêu cầu mã mới.",
  "This sync server sends no email.": "Máy chủ đồng bộ này không gửi email.",
  "The sync server could not send the email. Try again later.": "Máy chủ đồng bộ không gửi được email. Hãy thử lại sau.",
  "The second step is on already.": "Bước thứ hai đã được bật rồi.",
  "The password is not right.": "Mật khẩu không đúng.",
  "The sync server gave no session.": "Máy chủ đồng bộ không cấp phiên đăng nhập.",

  // svc/sync/folder/member.rs
  "The sync folder cannot be written ({e}).": "Không ghi được vào thư mục đồng bộ ({e}).",
  "The sync folder cannot be read ({e}).": "Không đọc được thư mục đồng bộ ({e}).",
  "The sync folder cannot be read.": "Không đọc được thư mục đồng bộ.",
  "No group syncs through this folder yet. Start one on the computer that has your data, then join it here with its code.":
    "Chưa có nhóm nào đồng bộ qua thư mục này. Hãy lập một nhóm trên máy có dữ liệu của bạn, rồi vào nhóm ở đây bằng mã của nhóm.",
  "This folder was made by a Glyx this one cannot read. Update Glyx.": "Thư mục này được tạo bởi một bản Glyx mà bản này không đọc được. Hãy cập nhật Glyx.",
  "A group syncs through this folder already. Join it with the group's code, or with an invite made on a computer that syncs.":
    "Đã có một nhóm đồng bộ qua thư mục này. Hãy vào nhóm bằng mã của nhóm, hoặc bằng mã mời tạo trên một máy đang đồng bộ.",
  "Choose an empty folder: Glyx keeps files of its own in it, and nothing else should be there.":
    "Hãy chọn một thư mục trống: Glyx để file riêng của nó trong đó, và không nên có gì khác.",
  "The group's file in this folder is damaged.": "File của nhóm trong thư mục này bị hỏng.",
  "That is not a group's code. Check it for a mistyped character.": "Đó không phải mã của nhóm. Hãy kiểm tra xem có gõ nhầm ký tự nào không.",
  "That code is not this folder's group's.": "Mã đó không phải của nhóm trong thư mục này.",
  "The code does not open the group.": "Mã không mở được nhóm.",
  "The group's keys are not in this folder yet. If a sync program carries it, wait for it to finish.":
    "Khoá của nhóm chưa có trong thư mục này. Nếu thư mục được một chương trình đồng bộ mang tới, hãy chờ nó xong.",
  "The group's keys do not open with that code.": "Khoá của nhóm không mở được bằng mã đó.",
  "The keys in this folder are not ones a computer of the group made. Do not sync through it.":
    "Khoá trong thư mục này không phải do một máy trong nhóm tạo. Đừng đồng bộ qua thư mục này.",
  "No invite with that code is in this folder: it was used, it ran out, or the folder has not been carried here yet.":
    "Không có mã mời nào như vậy trong thư mục này: mã đã được dùng, đã hết hạn, hoặc thư mục chưa được mang tới đây.",
  "That invite ran out. Make a new one on a computer that syncs.": "Mã mời đó đã hết hạn. Hãy tạo mã mới trên một máy đang đồng bộ.",
  "That invite is another group's.": "Mã mời đó là của nhóm khác.",
  "The invite holds no keys.": "Mã mời không chứa khoá nào.",
  "The sync folder is still bringing a change from another computer ({names}). Removing a computer waits for it, a day at most.":
    "Thư mục đồng bộ vẫn đang mang tới một thay đổi từ máy khác ({names}). Việc gỡ một máy sẽ chờ nó, tối đa một ngày.",
  "This computer's record is not in the folder.": "Thông tin của máy này không có trong thư mục.",
  "The group's keys are not in the folder.": "Khoá của nhóm không có trong thư mục.",
  "The sync folder is still bringing another computer's change. Glyx tries again once it has come.":
    "Thư mục đồng bộ vẫn đang mang tới thay đổi của một máy khác. Glyx sẽ thử lại khi nó tới.",
  "This computer lacks the group's newest key. Let it sync first.": "Máy này thiếu khoá mới nhất của nhóm. Hãy để nó đồng bộ trước.",
  // svc/sync/folder/member.rs, crates/sync-server
  "a name of 1 to 80 characters": "tên phải dài từ 1 tới 80 ký tự",

  // svc/sync/folder/place/http.rs
  "Type the address.": "Hãy nhập địa chỉ.",
  "Type the user name and password in their own boxes, not in the address.": "Hãy nhập tên người dùng và mật khẩu vào ô riêng của chúng, không nhập vào địa chỉ.",
  ["A place on the Internet is reached by https: plain http would show the password to the line. "
    + "Plain http is for this computer and your own network."]:
    "Một nơi trên Internet được kết nối qua https: http thường sẽ để lộ mật khẩu trên đường truyền. "
    + "http thường chỉ dùng cho máy này và mạng của riêng bạn.",

  // svc/sync/folder/place/s3.rs
  "Type the bucket's name, with no slash in it.": "Hãy nhập tên bucket, không có dấu gạch chéo.",
  "There is no bucket {bucket} at {endpoint}.": "Không có bucket {bucket} ở {endpoint}.",

  // svc/sync/engine/history.rs
  "This computer is not in the space that holds it.": "Máy này không ở trong không gian chứa mục đó.",
  "The server no longer keeps that version.": "Máy chủ không còn giữ phiên bản đó.",
  "That version does not open with this computer's keys.": "Phiên bản đó không mở được bằng khoá của máy này.",
  "A part of that version is no longer kept.": "Một phần của phiên bản đó không còn được giữ.",
  "That version belongs to another entry.": "Phiên bản đó thuộc một mục khác.",
  "This computer does not sync that.": "Máy này không đồng bộ mục đó.",

  // svc/sync/engine/snapshots.rs
  "That backup is no longer at the sync place.": "Bản sao lưu đó không còn ở nơi đồng bộ.",
  "That backup does not open with this computer's keys.": "Bản sao lưu đó không mở được bằng khoá của máy này.",
  "A part of that backup is not at the sync place (yet).": "Một phần của bản sao lưu đó không (hoặc chưa) có ở nơi đồng bộ.",
  "That backup is damaged.": "Bản sao lưu đó bị hỏng.",

  // svc/sync/engine/spaces.rs (and the engine's other files)
  "This computer is not in that space, so it cannot change who is.": "Máy này không ở trong không gian đó, nên không đổi được những máy ở trong.",
  "This computer stays in a space it changes: take another one out instead.": "Máy này phải ở lại trong không gian nó thay đổi: hãy đưa một máy khác ra.",
  "This computer has no key of the group.": "Máy này không có khoá của nhóm.",
  "Another change of that space came at the same moment; try again.": "Có một thay đổi khác của không gian đó tới cùng lúc; hãy thử lại.",
  "No such space.": "Không có không gian này.",
  "This computer is not in that space.": "Máy này không ở trong không gian đó.",
  "This computer is not in the space that holds it now, so it cannot move it.": "Máy này không ở trong không gian đang chứa mục đó, nên không chuyển được nó.",
  "this computer has no key of the space": "máy này không có khoá của không gian",
  "this computer is not in that space": "máy này không ở trong không gian đó",
  "the list of spaces kept changing on other computers; try again": "danh sách không gian liên tục thay đổi trên các máy khác; hãy thử lại",

  // crates/sync-server/src: what the server says, shown as it comes
  "this server takes no new accounts": "máy chủ này không nhận tài khoản mới",
  "a login is 3 to 64 letters, digits and @ . _ - +": "tên đăng nhập dài từ 3 tới 64 ký tự, gồm chữ, số và @ . _ - +",
  "that login is taken": "tên đăng nhập đó đã có người dùng",
  "the login or the password is not right": "tên đăng nhập hoặc mật khẩu không đúng",
  "too many tries; wait ten minutes": "thử quá nhiều lần; hãy chờ mười phút",
  "sign in again": "hãy đăng nhập lại",
  "the server could not save": "máy chủ không lưu được",
  "that is not this group's recovery key": "đó không phải khoá khôi phục của nhóm này",
  "the group has no account": "nhóm không có tài khoản",
  "this server makes groups for accounts only": "máy chủ này chỉ lập nhóm cho tài khoản",
  "that group exists": "nhóm đó đã tồn tại",
  "this account syncs already; join it instead": "tài khoản này đang đồng bộ rồi; hãy vào nhóm của nó",
  "this computer was not let into the group": "máy này chưa được cho vào nhóm",
  "a computer of that id is in the group": "đã có một máy với id đó trong nhóm",
  "the account, or the group, is taken already": "tài khoản hoặc nhóm đó đã tồn tại",
  "twenty invites wait already; cancel one": "đã có hai mươi mã mời đang chờ; hãy huỷ một mã",
  "the group's key moved on; read the keyring and make the invite again": "khoá của nhóm đã đổi; hãy đọc lại vòng khoá rồi tạo lại mã mời",
  "the group is full ({mb} MB)": "nhóm đã đầy ({mb} MB)",
  "that is not an email address": "đó không phải địa chỉ email",
  // import/mod.rs, plugins.rs: a package from outside the gallery
  ["This package is not the one the Glyx gallery lists at that address (its SHA-256 differs). " +
    "It may have been changed on the way or on the server; nothing was installed."]:
    "Plugin này không phải plugin mà thư viện Glyx liệt kê ở địa chỉ đó (SHA-256 khác). " +
    "Có thể nó đã bị thay đổi trên đường tải hoặc trên máy chủ; chưa có gì được cài.",
  ["This package is not the one the {name} catalog lists at that address (its SHA-256 differs). " +
    "It may have been changed on the way or on the server; nothing was installed."]:
    "Plugin này không phải plugin mà danh mục {name} liệt kê ở địa chỉ đó (SHA-256 khác). " +
    "Có thể nó đã bị thay đổi trên đường tải hoặc trên máy chủ; chưa có gì được cài.",
  ["Glyx cannot verify who made this package: the {name} catalog lists it, but that catalog is not signed. " +
    "Install it only if you trust {source}."]:
    "Glyx không xác minh được ai làm plugin này: danh mục {name} có liệt kê, nhưng danh mục đó không được ký. " +
    "Chỉ cài nếu bạn tin {source}.",
  ["Glyx cannot verify who made this package: it is not in the Glyx gallery. Install it only if you trust {source}."]:
    "Glyx không xác minh được ai làm plugin này: nó không có trong thư viện Glyx. Chỉ cài nếu bạn tin {source}.",
  ["Glyx cannot verify who made this package (the Glyx gallery could not be checked: {why}). " +
    "Install it only if you trust {source}."]:
    "Glyx không xác minh được ai làm plugin này (không kiểm tra được thư viện Glyx: {why}). Chỉ cài nếu bạn tin {source}.",
  "This package needs Glyx {min} or later; this is Glyx {host}. Update Glyx to use it.":
    "Plugin này cần Glyx {min} trở lên; đây là Glyx {host}. Hãy cập nhật Glyx để dùng nó.",
  // svc/sync/folder/place/http.rs, s3.rs, webdav.rs: {what} is one of the two below
  "{what} refused the sign-in ({status}{why})": "{what} từ chối đăng nhập ({status}{why})",
  "{what} answered {status}{code} to {method}": "{what} trả lời {status}{code} cho {method}",
  "The S3 bucket": "Bucket S3",
  "The WebDAV share": "Thư mục WebDAV",
  // mirror.rs: {what} is one of the verbs below
  "cannot {what} {path}: {e}": "không {what} được {path}: {e}",
  "make": "tạo",
  "read": "đọc",
  "write": "ghi",
  "delete": "xoá",
};
