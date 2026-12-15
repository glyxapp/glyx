# Đồng bộ các máy qua một thư mục

*[English](sync-through-a-folder.md)*

Glyx giữ cho những gì bạn tạo trong nó (ghi chú, việc cần làm, danh sách, bảng, và nếu muốn thì cả dashboard) giống nhau trên các máy của bạn, qua một thư mục mà máy nào cũng thấy. Không cần máy chủ, không cần tài khoản: một thư mục trên ổ mạng, hoặc một thư mục được OneDrive, Dropbox, Google Drive hay Syncthing mang qua lại giữa các máy, là đủ.

Mọi thứ Glyx đặt vào thư mục đó đều được niêm (mã hoá) trên máy của bạn trước. Bên giữ thư mục, chẳng hạn Microsoft hay Dropbox, chỉ thấy những file mà nội dung và tên đều không đọc ra được gì, kể cả tên các máy của bạn.

> **Mới ở bản này.** Đồng bộ qua thư mục đã được thử với hai Glyx trên một máy, chưa thử với OneDrive, Dropbox hay ổ mạng giữa hai máy thật. Hãy để *Data & backups* bật, như mặc định.

Giao diện của Glyx bằng tiếng Anh, nên tên các nút và mục dưới đây giữ nguyên như trên màn hình.

## Trước khi bắt đầu

- **Glyx trên mỗi máy**, cùng phiên bản hoặc một bản gần đây.
- **Một thư mục mà cả hai máy cùng tới được**:
  - một thư mục chia sẻ trên ổ mạng (`\\server\share\Glyx sync`), hoặc
  - một thư mục nằm trong OneDrive, Dropbox, Google Drive hay Syncthing, được đồng bộ về cả hai máy, hoặc
  - một thư mục trên WebDAV (Nextcloud, một NAS) hay trong một bucket S3 (MinIO, Cloudflare R2, Backblaze B2, Amazon S3). Chọn ở mục **Where**, rồi nhập địa chỉ cùng tên và mật khẩu, hoặc cặp khoá: Glyx giữ chúng trong Credential Manager của Windows.
- **Thư mục trống cho máy đầu tiên.** Glyx để file riêng của nó trong đó, và không nên có gì khác. Hãy tạo một thư mục mới, ví dụ `OneDrive\Glyx sync`.
- **Với OneDrive:** bấm chuột phải vào thư mục, chọn *Always keep on this device*, để file luôn có sẵn trên máy khi Glyx đọc.
- **Không dùng thư mục dữ liệu của Glyx.** Nếu bạn đã để cả thư mục dữ liệu của Glyx trong OneDrive và mở nó trên cả hai máy (*Settings › Folders*), thì không cần thêm cách này: chọn một trong hai cách thôi.

## Cái gì được đồng bộ, cái gì ở lại

| Được đồng bộ | Ở lại trên từng máy |
|---|---|
| Những gì bạn tạo trong widget: ghi chú, việc cần làm, danh sách, bookmark, các dòng của bảng, v.v. | Tài khoản trong Authenticator |
| Số liệu mỗi máy tự đếm, như số token AI đã dùng: máy nào giữ số của máy đó, và xem được số của các máy khác | Mật khẩu và API key bạn đã nhập cho widget |
| Dashboard (`glyx.yml`: các trang, thẻ, giao diện, chế độ cửa sổ) và dữ liệu riêng của từng widget trên đó, chỉ trên những máy bạn bật | Bộ nhớ đệm, bản sao lưu, và dữ liệu widget chỉ giữ cho riêng máy này |

Bạn chọn ở *Settings › Sync › What this computer syncs*:

- **theo từng widget:** widget bị tắt ở đó không gửi dữ liệu của nó đi và không nhận dữ liệu của máy khác;
- **Dashboard:** bật lên thì máy này nhận dashboard mà các máy kia đang dùng chung, còn dashboard cũ của nó được giữ ở *Data & backups › Backups › Config*. Để tắt trên máy nào cần giữ các trang riêng, ví dụ máy ở công ty có trang *Work*.

## Bắt đầu trên máy đầu tiên

Hãy bắt đầu trên máy có dữ liệu bạn quý nhất. Khi máy khác vào nhóm sau đó, không có gì của máy nào bị lấy đi: dữ liệu hai bên được gộp lại.

1. Mở *Settings › Sync*. Ở câu **Where do your computers meet?** chọn **Folder or cloud storage**, và ở câu **Is this your first computer?** chọn **Start a new group**. Trang chỉ hiện biểu mẫu đó; hai lựa chọn vẫn nằm phía trên để đổi lại.
2. Xem lại **This computer's name** (tên máy này): các máy khác sẽ gọi máy này bằng tên đó.
3. Ở mục **Start a group in a folder**, để **Kept in** là một thư mục, bấm **Choose…** rồi chọn thư mục trống, hoặc gõ đường dẫn đầy đủ của nó.
4. Bấm **Start syncing**.
5. Glyx hiện **mã của nhóm** (*your group's code*), gồm sáu cụm chữ và số. **Hãy chép lại, hoặc lưu vào trình quản lý mật khẩu.** Mã chỉ hiện một lần, và không ai cho bạn xem lại được. Muốn đóng cửa sổ, hãy gõ **4 ký tự cuối** của mã (không tính dấu gạch, chữ hoa hay thường đều được) rồi bấm **Continue**.

Từ lúc đó dữ liệu của máy này nằm trong thư mục, đã được niêm. Đầu trang *Settings › Sync* ghi **Up to date** và thư mục đang dùng để đồng bộ.

## Thêm một máy khác

1. Chờ cho thư mục về tới máy đó: OneDrive hay Dropbox đã hiện thư mục cùng các file trong nó, hoặc ổ mạng đã truy cập được.
2. Mở *Settings › Sync* trên máy đó, chọn **Folder or cloud storage**, rồi **Join a group**, và xem lại **This computer's name**.
3. Ở mục **Join a group in a folder**, chọn **đúng thư mục đó**, theo đường dẫn của nó trên máy này. Đường dẫn có thể khác máy kia, ví dụ tên người dùng khác trong `C:\Users\…\OneDrive`.
4. Ở dòng **Code**, gõ **mã của nhóm**. Chữ hoa hay thường, có hay không có dấu gạch, đều được.
5. Bấm **Join**.

Nếu máy này cũng đã có dữ liệu riêng, Glyx sẽ hiện trước mục **Before this computer joins in**: với mỗi widget, bao nhiêu mục sẽ chuyển về đây, bao nhiêu mục sẽ chuyển sang máy kia, và bao nhiêu mục cả hai cùng có sẽ được gộp. Chưa có gì được gộp cho tới khi bạn bấm **Start syncing**. Bấm **Leave** thì máy giữ nguyên như cũ. Trong cả hai trường hợp, Glyx đều sao lưu dữ liệu của máy này trước khi vào nhóm (*Data & backups*).

**Dùng mã mời thay cho mã của nhóm.** Trên một máy đang đồng bộ, *Computers › Add a computer…* tạo một mã ngắn hơn, dùng được trong một ngày, cho một máy. Dùng nó khi bạn không muốn gõ mã của nhóm trên một máy nào đó. Mã mời bị xoá khỏi thư mục khi đã dùng, và mọi mã mời đều mất hiệu lực khi bạn gỡ một máy.

## Dùng hằng ngày

- **Thay đổi tới trong vài giây** khi dùng thư mục trên ổ mạng. Với OneDrive, Dropbox hay Google Drive thì lâu bằng thời gian dịch vụ đó mang file qua, thường từ vài giây tới một phút.
- **Mất mạng cũng không sao.** Cứ dùng như thường; thay đổi được giữ trên máy và đi khi thư mục truy cập lại được. Lúc đó đầu trang *Settings › Sync* ghi *The sync folder cannot be reached; changes wait here*, và sơ đồ ở đầu trang *Settings › Data & backups* cũng vậy. Quá 15 phút, một dải dưới thanh tiêu đề cũng báo điều đó.
- **Một dải dưới thanh tiêu đề** báo khi việc đồng bộ cần tới bạn: máy này đã bị gỡ khỏi nhóm, máy thiếu một khoá, có thay đổi đang giữ lại chờ bạn, hoặc thư mục đã không truy cập được một lúc lâu. **Open Sync settings** đưa bạn tới đó; ✕ ẩn dải đi cho tới khi có chuyện khác.
- **Có máy mới vào nhóm.** Các máy khác báo ở mục **New in your group** cho tới khi bạn bấm **OK**. Nếu không phải bạn thêm máy đó, bấm **Not me: remove it**.
- **Held for you (đang giữ lại chờ bạn).** Nếu thay đổi từ máy khác sẽ xoá phần lớn một danh sách (một lần lỡ tay trên một máy là thứ lan ra mọi máy nhanh nhất), Glyx không áp dụng mà hỏi bạn: **Let it through** (cho qua) hay **Keep mine** (giữ bản của máy này).
- **Replaced by a later change (bị thay bởi thay đổi sau).** Khi hai máy cùng sửa một giá trị đơn (một đoạn chữ, một con số) trước khi kịp đồng bộ, thay đổi sau được giữ, còn bản kia được cất 30 ngày ở mục này, bấm **Put it back** để lấy lại. Danh sách, sổ ghi chú và bảng được gộp theo từng mục: mục thêm ở cả hai máy đều được giữ, mục xoá ở một máy thì bị xoá ở cả hai, và khi cả hai cùng sửa một mục thì lần sửa sau của mục đó được giữ.
- **Check** so máy này với thư mục, từng mục một, và không thay đổi gì. Kết quả *All … are the same here and there* nghĩa là hai bên giống nhau; nếu không, nó cho biết vòng đồng bộ tới sẽ đưa những gì về khớp nhau.
- **Activity** liệt kê những gì đã gửi, đã nhận, đã gộp, theo từng widget, không bao giờ kèm nội dung dữ liệu.
- **Có dữ liệu chỉ ở vài máy.** Ở mục **Spaces**, bấm **New space…**, đặt tên và chọn những máy ở trong đó. Rồi chọn không gian đó cạnh một widget ở *What this computer syncs*, hoặc cạnh một bộ sưu tập của nó (mỗi danh sách của To-do là một bộ). Máy ngoài không gian không tải được, không mở được những gì trong đó, kể cả khi có bản chép cả ổ đĩa, và xoá bản nó đang có. **Who is in it…** thêm máy vào sau: máy đó nhận những gì không gian đang giữ. Máy ngoài không gian thôi nhận, và giữ bản nó đang có tới khi bạn bảo: *Keep here* hay *Delete here…* ở mục *Data of spaces this computer is not in*.
- **Một trang, hay một option, chỉ ở một máy.** Khi dashboard được chia sẻ, mỗi trang đi riêng, nên hai máy sửa được hai trang khác nhau. Bấm chuột phải vào tab của trang và chọn **Only on this computer** để giữ trang đó ở máy này; dưới phần option của widget, **Only on this computer** giữ một giá trị (ví dụ thành phố) ở máy này, các máy kia giữ giá trị của chúng.

## Gỡ một máy

Với máy bạn đã bán, bị mất, hoặc không dùng nữa:

1. Trên một máy vẫn đang đồng bộ, mở *Settings › Sync › Computers*.
2. Bấm **Remove…** cạnh máy đó, rồi xác nhận.

Glyx đổi khoá dùng để niêm dữ liệu, đưa khoá mới cho các máy còn lại, rồi niêm lại mọi thứ trong thư mục bằng khoá đó. Việc này mất một lát. Từ đó:

- máy bị gỡ ngừng đồng bộ ngay khi nó nhìn thấy thư mục, và không đọc được gì được ghi sau đó;
- những gì nó còn ghi vào thư mục sẽ bị các máy khác bỏ qua;
- mọi mã mời mất hiệu lực.

Những gì máy đó đã có thì vẫn nằm trên nó. Nếu nó vẫn mở được thư mục, nó vẫn đọc được những gì có trong thư mục trước lúc bị gỡ. Để chắc chắn, hãy cắt luôn quyền truy cập thư mục của máy đó (ngừng chia sẻ, hoặc đăng xuất OneDrive trên máy đó).

**Máy bị mất hay bị lấy cắp:** chọn **Remove, and erase it there**. Lần tới máy đó nhìn thấy thư mục, nó quên khoá và xoá những gì nó đã đồng bộ, các bản sao lưu dữ liệu của nó và những gì nó giữ của các máy khác. Nếu nó không bao giờ thấy thư mục nữa thì nó không bao giờ xoá, nên hãy cắt luôn quyền truy cập thư mục của nó.

Nếu máy bạn dùng để gỡ có bật Windows Hello, Glyx hỏi Windows Hello trước (PIN, vân tay hay khuôn mặt), cũng như trước khi đổi mã của nhóm.

Nếu hai máy cùng gỡ hai máy khác một lúc, trước khi thư mục kịp đồng bộ, Glyx sẽ đổi khoá thêm một lần khi nhận ra, để không máy nào bị gỡ đọc được những gì ghi sau đó. Gỡ máy từ một máy thì đơn giản hơn.

**Cài lại Windows trên cùng một máy?** Khi vào nhóm, Glyx nhận ra đó là cùng một máy và hỏi máy này có thay chỗ mục cũ không: **Take its place** chuyển sang những gì bản cài cũ tự đếm (như số token đã dùng) và gỡ mục cũ. **Ổ mới hay máy mới?** Trên máy đó, bấm **This computer replaces it…** cạnh mục cũ, việc cũng như vậy.

**Bản sao lưu ở nơi đồng bộ.** Mỗi ngày một lần, mỗi máy còn để vào thư mục một bản niêm của bản sao lưu dữ liệu mới nhất của nó; giữ 7 ngày, 4 tuần và 6 tháng của mỗi máy. Chúng nằm ở *Settings › Data & backups › Backups › At the sync place*, và khôi phục được như các bản khác, từ bất kỳ máy nào trong nhóm.

## Ngừng đồng bộ trên một máy

Trong *Settings › Sync*, ở cuối trang, bấm **Leave…** cạnh *Stop syncing here*. Máy đó quên khoá đồng bộ của nó; dữ liệu vẫn giữ nguyên, và các máy khác vẫn tiếp tục. Muốn quay lại, vào nhóm lại bằng mã của nhóm.

## Giữ mã của nhóm cẩn thận

- **Mã là chìa khoá của nhóm.** Ai có mã và đọc được thư mục thì vào được nhóm và đọc được mọi thứ trong đó. Hãy giữ nó như giữ mật khẩu.
- **Không xem lại được.** Nếu mất mã trong khi các máy vẫn đang đồng bộ thì không sao: thêm máy mới bằng mã mời tạo từ một máy đang đồng bộ, hoặc đổi mã mới cho nhóm (xem dưới).
- **Nếu lộ mã:** trên một máy đang đồng bộ, mở *Settings › Sync*, ở mục *Computers* bấm **New code…** cạnh *Group's code*. Gõ lại 4 ký tự cuối của mã mới để đóng hộp thoại, như lúc lập nhóm. Mã cũ hết dùng được; các máy khác vẫn ở trong nhóm mà không phải gõ gì, và ai giữ mã cũ chỉ đọc được những gì đã đồng bộ trước đó. Nếu đã có ai vào nhóm bằng mã cũ, gỡ cả máy đó.
- **Nếu mất mã và mất cả mọi máy cùng lúc** thì không ai mở được thư mục, kể cả Glyx. Hãy cất mã ở một nơi khác ngoài các máy đó.

## Khi có trục trặc

| Glyx báo | Cách xử lý |
|---|---|
| *No group syncs through this folder yet* | Thư mục chưa về tới máy này, hoặc đây là thư mục khác. Chờ OneDrive hay Dropbox chạy xong, rồi xem trong thư mục có file `glyx-sync.json` chưa. |
| *The group's keys are not in this folder yet* | Thư mục vẫn đang về. Chờ một chút rồi thử lại. |
| *Choose an empty folder* | Máy đầu tiên cần một thư mục trống. Hãy tạo thư mục mới. |
| *Give the folder's full path* | Gõ đường dẫn từ ký tự ổ đĩa (`C:\…`) hoặc từ máy chủ (`\\server\share\…`), hoặc dùng **Choose…**. |
| *That code is not this folder's group's* | Mã đó là của nhóm khác, hoặc đây là thư mục khác. |
| *That is not a group's code* / *not an invite code* | Gõ nhầm một ký tự: ký tự cuối của mã dùng để kiểm các ký tự còn lại. Mã không dùng các chữ I, L, O, U; nếu bạn gõ O, I hay L, Glyx đọc thành 0, 1 hay 1. |
| *No invite with that code is in this folder* | Mã mời đã được dùng, đã hết hạn (sau một ngày), đã có máy bị gỡ từ lúc tạo mã, hoặc thư mục chưa về tới máy. Tạo mã mời mới, hoặc dùng mã của nhóm. |
| *The sync folder cannot be reached* | Ổ mạng bị ngắt, hoặc thư mục đã bị chuyển chỗ hay đổi tên. Thay đổi được giữ trên máy này cho tới khi thư mục trở lại. |
| *This computer was removed from the group* | Một máy khác đã gỡ máy này. Nếu là nhầm, vào nhóm lại bằng mã của nhóm. |
| Trong thư mục có file tên *conflicted copy* hay *-TÊNMÁY* | Chương trình đồng bộ tạo ra khi hai máy cùng ghi một lúc. Glyx bỏ qua chúng; bạn có thể xoá. |

Đừng sửa, chuyển hay xoá các file của Glyx trong thư mục. Xoá thư mục không xoá gì trên các máy, nhưng việc đồng bộ sẽ dừng.

## Thư mục hay máy chủ?

Thư mục là cách đơn giản nhất: không phải chạy gì, không cần tài khoản. Một máy chủ đồng bộ của Glyx ([`glyx-sync`](../../src-tauri/crates/sync-server/README.md)), do bạn tự chạy, có thêm:

- đăng nhập bằng tài khoản thay cho mã;
- một trang web để xem và gỡ máy khi không có máy nào bên cạnh;
- các phiên bản trước của những gì bạn đã sửa, giữ 30 ngày;
- gỡ máy có hiệu lực ngay;
- thay đổi tới trong khoảng một giây.

Cả hai cách niêm dữ liệu như nhau. Cách hoạt động bên trong được viết ở [docs/sync.md](../sync.md).
