# Git (glyx.git, mini app)

> Trạng thái: **Đợt 1 đã làm** (2026-12-15): thẻ; màn hình bốn tab Thay đổi, Lịch sử, Nhánh, Stash; fetch, pull, push; thêm từng đoạn (hunk) vào commit; so sánh hai nhánh. · Code: `src-tauri/src/svc/git/` (`run.rs` chạy git, `parse.rs` đọc kết quả và kiểm tra giá trị, `repos.rs` danh sách repository, `mod.rs` từng việc), `src-tauri/src/bridge/git.rs` (`git.*`), `plugins/glyx.git/` (`diff.js` đọc patch, `store.js` dữ liệu, `ui.js` các mảnh giao diện, `screen.js` màn hình, `main.js` thẻ), `tools/plugin-dev/fake-git.mjs` (git giả cho dev host). · Test: `src-tauri/src/svc/git/tests.rs` (với git thật), `test/sdk/glyx.git.test.mjs`, `tools/smoke/git-app.mjs` (trong app thật).
>
> Đã xem trong app thật (bản debug chạy ngoài màn hình, 2026-12-15): thẻ và bốn tab với một repository tạo tạm (stage, hunk, commit, nhánh, so sánh, stash) và với chính repository này (chỉ đọc). · Liên quan: [extension-kinds.md](extension-kinds.md) §3 (mini app), [network-app.md](network-app.md) (một app khác chỉ dành cho gói đi kèm Glyx), [DESIGN.md](DESIGN.md) §4 (quyền), §12 (bảo mật), §14 (ngân sách hiệu năng).

Người viết code thường mở cả một IDE chỉ để dùng phần Git của nó: xem mình đã sửa gì, commit, đổi nhánh, push, xem lại một nhánh trước khi gộp. App này làm đúng phần đó, ngay trong Glyx: mở trong một giây, không nạp project, không chiếm vài trăm MB.

Yêu cầu xuyên suốt: **nhẹ và không bao giờ làm thay người dùng điều họ không bấm**. App không tự fetch, không tự commit, không chạy nền; nó chỉ đọc trạng thái khi có người nhìn.

## 1. Thẻ, Home và thanh icon

Màn hình của một repository gồm một thanh trên (Home, repository, lùi, tiến; nhánh đang checkout cùng fetch, pull, push nằm ở đầu mục Thay đổi), một **thanh icon** dọc mép trái (Tệp, Nhánh, Commit; rồi sau một vạch ngắn là Thay đổi, có số đếm, nơi commit), rồi danh sách của mục đó và thứ đang chọn trong danh sách. ‹ và › sau tên repository để lùi và tiến qua những chỗ đã xem (repository, Home, mục trên thanh icon, thư mục hoặc tệp đang chọn và tab của nó, commit, nhánh; tối đa 100 bước, `screen.js` `NAV`), cũng như Alt+← / Alt+→ và hai nút bên hông chuột; đi tới chỗ mới sau khi lùi thì các bước phía trước bị bỏ. Mục **Nhánh** khi chưa chọn nhánh nào là một bảng mọi nhánh (`drawTable`), như Azure DevOps: tab Tất cả, Trên máy, Remote, Cũ (90 ngày không có commit), ô *Tìm tên nhánh*, *New branch*; nhánh gom theo thư mục từ các phần của tên, bấm để thu gọn; mỗi nhánh có commit mới nhất (bấm để mở), tác giả, ngày viết, và Behind | Ahead so với nhánh mặc định (`git.branchStats`: một lệnh `for-each-ref` với `%(ahead-behind:base)`; nhánh mặc định là HEAD của remote, không có thì main hoặc master), nút Compare khi rê chuột, ⋯ và chuột phải (`branchItems`: New branch, New pull request mở trang tạo PR của remote trên Azure DevOps, GitHub hoặc GitLab (`prUrl`, từ remote https hay ssh); xem tệp, lịch sử, Compare, Set as compare branch và Set as default branch (`cmpBase`, `defBase`, ghi nhớ theo repo: Behind | Ahead tính so với nhánh so sánh, không có thì nhánh mặc định, nhánh này có nhãn Default); chuyển sang, merge, rebase, sao chép tên, đổi tên, xoá). Bấm một dòng để mở trang của nhánh (chiếm trọn khung, không có danh sách bên trái; bấm vào tên nhánh để sang nhánh khác; khi so sánh, dòng tiêu đề đọc là nhánh này so với nhánh kia (chọn ngay ở đó) rồi ⇄; ngay trên dòng tab, bên phải, có ahead và behind là hai nhãn, Files changed | Commits kèm số, Chỉ thay đổi của nhánh / Toàn bộ khác biệt nằm trong một menu); *Nhánh /* trước tên (hoặc bấm lại Nhánh trên thanh icon) để quay về bảng. *New branch* (ở mục Nhánh, menu của nhánh hay của commit) hỏi tên nhánh, *Dựa trên* gì (ô gợi ý mọi nhánh, nhánh remote và tag), *Checkout nhánh* (có tick: `git switch -c`; không: `git branch`), và khi gốc là nhánh remote thì *Theo dõi nhánh remote* (`track`: `--track` hoặc `--no-track`); tên tự theo nhánh remote cho tới khi bạn gõ tên khác. Lịch sử của tệp, thư mục hay nhánh hiện 200 commit, rồi tải tiếp 200 commit nữa khi cuộn gần cuối hoặc bấm *Tải thêm* (`moreAtEnd`, `skip` của git.log). Ô tác giả (mục Commits, thanh lọc lịch sử) gợi ý người viết commit trong khung riêng của app (`suggestAuthors`, lấy từ git.authors, đọc một lần cho mỗi phạm vi; ↑ ↓ Enter Esc), không dùng danh sách của trình duyệt. Lịch sử của nhánh có đồ thị như mục Commits (`graph`, `graphCell` theo chiều cao dòng của danh sách), trừ khi đang lọc. Thanh phía trên lọc danh sách (`histBar`): tìm chữ trong nội dung commit, theo tác giả (có gợi ý, ai nhiều commit nhất lên đầu), kèm số kết quả; phần thay đổi của commit được bấm hiện bên dưới, song song, hoặc toàn khung (`layButtons`, `histLay`, được ghi nhớ), × hoặc Esc để đóng. Lịch sử này có icon trước người viết, thời gian và mã commit; nút chuyển ở đầu danh sách cho xem mỗi commit một dòng, các cột thẳng hàng (`histDense`, được ghi nhớ cho mọi danh sách như vậy). Đang sửa dở mà rời ô sửa (bấm tab khác, tệp khác, mục khác, Home hay bất kỳ nút nào ngoài ô sửa, hoặc lùi / tiến) thì app hỏi trước (`leaveEdit`): *Lưu* thì ghi rồi đi tiếp, *Bỏ chỗ sửa* thì bỏ rồi đi tiếp, *Huỷ* thì ở lại. Chuột phải vào nội dung tệp (mục Tệp), vào blame hoặc vào diff thì có *Sao chép dòng* (dòng dưới con trỏ; ở chế độ hai cột là phía dưới con trỏ), rồi tới menu của tệp (`contentItems`), có thêm Sửa và mở bằng Code ở mục Tệp khi đang ở nhánh checkout. Menu của một tệp (chuột phải, hoặc ⋯ trên diff) sao chép được đường dẫn, tên tệp và nội dung tệp (`copyContent`: đúng phiên bản đang xem, ở commit đó, trên nhánh đó, hoặc trong thư mục làm việc; tối đa 2 MB). Chuột phải (hoặc phím menu, Shift+F10) mở menu riêng của app cho thứ đang trỏ tới: tệp hoặc thư mục, tệp đã sửa, commit, nhánh hoặc tag, stash, repository trên Home, cùng các việc như menu ⋯ của nó (`screen.js` `contextItems`); có Sao chép đầu tiên khi đang chọn chữ; chỗ khác không có menu, và không bao giờ hiện menu của webview (Inspect), trừ trong ô nhập. Xem một thứ và làm gì với nó được tách riêng: Lịch sử, So sánh, Blame là cách xem tệp đang chọn chứ không phải một nơi; so sánh nhánh là việc làm từ một nhánh; stash đi cùng Thay đổi. Giống cách Azure DevOps và GitHub làm.

| Mặt | Trả lời | Đọc khi nào |
|---|---|---|
| **Thẻ** | Đang ở nhánh nào, còn bao nhiêu commit chờ push hoặc pull, đã sửa những tệp nào | Theo `refresh` của thẻ (15 giây), chỉ khi trang đang mở |
| **Home** | Mọi repository đã thêm, mỗi cái có gì (nhánh, tag, commit, tệp, dung lượng, commit cuối), và với repository đang mở thì số thay đổi | Khi bấm ngôi nhà trên thanh (`git.summary` một lần cho mỗi repository) |
| **Tệp** | Thư mục và tệp của một nhánh theo nội dung đã commit; nội dung, lịch sử, so sánh với nhánh khác, blame của một tệp | Khi mở mục (mục đầu tiên), mỗi thư mục khi được mở ra, mỗi tab của tệp khi được chọn |
| **Thay đổi** | Tệp nào sẽ vào commit, tệp nào chưa; từng dòng đã đổi; commit; các stash | 3 giây một lần khi màn hình đang được nhìn |
| **Commit** | Các commit và đồ thị nhánh; một commit đã đổi gì | Khi mở mục, và khi HEAD dịch chuyển |
| **Nhánh** | Mọi nhánh và tag; một nhánh so với nhánh khác, như một pull request | Khi mở mục |

### 1.1 Thẻ

Tên repository, nhánh, `↓n ↑n`, một dòng đếm (`2 sẽ commit · 6 thay đổi`, hoặc *Sạch*), rồi các tệp khi còn chỗ: xung đột trước, tệp chưa thêm vào commit, rồi tệp đã thêm. Bấm vào thẻ để mở app. Option `repo` chọn repository theo tên thư mục; để trống thì thẻ theo repository đang mở trong app (storage `repo` của gói). Trên khay và pill: số tệp đã sửa, hoặc `✓`.

### 1.2 Home

Ngôi nhà trước tên repository hiện mọi repository đã thêm thay cho thanh icon, dạng thẻ hoặc dạng bảng thẳng cột (nhánh và thay đổi, số nhánh, tag, commit, tệp, dung lượng, commit cuối; hai nút góc trên bên phải; lưu trong storage `homeView` của gói). Mỗi repository cho biết nhánh hiện tại, số nhánh, tag, commit, số tệp và dung lượng tệp, commit cuối, thư mục và địa chỉ `origin` (đã bỏ user và mật khẩu: `parse::bare_url`); repository đang mở có thêm số thay đổi và `↑n ↓n`. Trên Home không có nút nào push, pull hay commit, và không repository nào hiện như đang được chọn (nút repository trên thanh được ẩn): những việc đó làm trong repository. Bấm để mở; ⋯ để mở thư mục hoặc bỏ khỏi danh sách; *Thêm repository…*. Các con số lấy từ `git.summary`, đọc cho từng repository khi mở Home (`symbolic-ref`, `for-each-ref`, `ls-tree -r -l HEAD`, `rev-list --count`, `log -1`, `count-objects`, `remote get-url`), không đọc theo nhịp. Trong lúc đó nút nhánh và các nút sync trên thanh được ẩn.

### 1.3 Tệp

Bên trái là cây thư mục của nhánh đang xem, theo nội dung đã commit (`git.tree`, `git ls-tree`), mỗi thư mục chỉ đọc khi được mở ra. Thanh tiêu đề bên phải cho biết đang ở đâu, như Azure DevOps: nhánh đang xem dạng chip, rồi đường dẫn, mỗi thư mục trong đó bấm được (biểu tượng thư mục là thư mục gốc). Bấm chip để chọn nhánh hoặc tag khác mà không checkout (*Về dev* để quay lại nhánh đang dùng); các thư mục đang mở vẫn mở nếu nhánh đó còn có. Trên nhánh đang dùng, tệp đã sửa mà chưa commit có chữ cái trạng thái, thư mục chứa tệp như vậy có một chấm.

Chọn một thư mục (trong cây hoặc trên đường dẫn; chưa chọn gì thì là thư mục gốc) thì bên phải liệt kê thư mục và tệp bên trong, bấm để đi vào, kèm Lịch sử của thư mục. Chọn một tệp thì có bốn tab:

- **Nội dung**: trên nhánh đang checkout, nút **Sửa** biến tệp (bản trong thư mục làm việc lúc đó) thành ô sửa có số dòng: *Lưu* (Ctrl+S) ghi tệp (`git.write`) và tệp hiện ở mục Thay đổi để commit; *Huỷ* (Esc) hỏi trước khi bỏ chỗ đã sửa; phím Tab gõ ký tự tab. Chỗ sửa chưa lưu được giữ khi bạn xem chỗ khác (một dòng phía trên tệp cho sửa tiếp hoặc bỏ). Trên nhánh khác, nút Sửa nhắc chuyển sang nhánh đó trước. *Mở bằng* mở tệp bằng Visual Studio Code hoặc chương trình mặc định (`git.openWith`). Các dòng có đánh số (`git.file`, `git cat-file blob`: không filter, không textconv); tệp nhị phân thì báo là nhị phân; tối đa 2 MB.
- **Lịch sử**: các commit đã sửa tệp trên nhánh đang xem (`git.log` có `paths`), mặc định chỉ có danh sách; bấm một commit thì bên dưới hiện commit đó đã làm gì với tệp (`git.diff` `of: commit` có `paths`), kèm *Mở commit* (ở mục Commit) và × để đóng (hoặc Esc, hoặc bấm lại commit đó).
- **So sánh**: tệp trên nhánh đang xem so với chính tệp đó trên một nhánh khác, chọn ở phía trên (`git.diff` `of: range` có `paths`).
- **Blame**: dòng nào ai viết, khi nào, trong commit nào (`git.blame`, `git blame --porcelain --no-textconv`, tối đa 20.000 dòng); một loạt dòng của cùng một commit chỉ ghi tên commit một lần, vạch màu bên cạnh càng ấm là commit càng mới; bấm mã commit để mở nó ở mục Commit.

Menu ⋯ của một nhánh ở mục Nhánh có *Xem tệp của nhánh*.

### 1.4 Thay đổi


Cột trái: ô ghi nội dung commit, nút commit (*Commit n tệp* khi có tệp đã thêm, *Commit tất cả* khi chưa: thêm hết rồi commit, như *Commit All* của Visual Studio), *Amend*; rồi ba danh sách *Xung đột*, *Sẽ commit*, *Thay đổi*. Mỗi dòng là tên tệp, thư mục (mờ), các nút hiện khi rê chuột (thêm, bỏ, bỏ thay đổi) và chữ cái trạng thái. Cột phải: diff của tệp đang chọn, *Một cột* hoặc *Hai cột*, phần đổi trong một dòng được tô đậm hơn, và trên mỗi đoạn có nút thêm, bỏ hoặc bỏ thay đổi riêng đoạn đó.

Bỏ thay đổi và xoá tệp mới thì không hoàn tác được, nên app hỏi trước trong hộp thoại của chính trang (không dùng `host.confirm`: người dùng bỏ thay đổi nhiều lần một phút, quá giới hạn 5 câu hỏi một phút của nó). Khi một merge, rebase, cherry-pick hoặc revert đang dở, một dải báo hiện phía trên với *Tiếp tục* và *Huỷ bỏ*.

Tệp đã sửa hiện diff; phía trên là nhóm để xem trước (*Inline* / *Side by side*, *Mở bằng*, ⋯) rồi nhóm để làm sau (*Bỏ thay đổi*, *Stage* là việc chính nên nằm cuối). Nhấp đúp vào một dòng của diff (tệp chưa stage, dạng chữ) để sửa tệp ngay tại đó, theo nội dung trong thư mục làm việc: con trỏ đặt ở dòng đó, các dòng đã đổi so với commit cuối có vạch màu ở cột số dòng (thêm, sửa, chỗ bị xoá, lấy từ diff không có ngữ cảnh); *Lưu* (Ctrl+S) hoặc *Huỷ* (Esc, hỏi trước khi bỏ chỗ đã sửa) để quay lại diff đã đọc lại. Menu chuột phải có thêm xem diff, sửa, Visual Studio Code và *Bỏ qua và ngừng theo dõi* (`git.ignore`: thêm dòng `/đường-dẫn` vào cuối `.gitignore` ở thư mục gốc, escape `#`, `!`, ký tự đại diện và khoảng trắng cuối, rồi `rm --cached` nếu git đang theo dõi tệp; tệp vẫn còn trên máy).

**Stash** nằm ở đây: nút *Cất tạm* cạnh *Commit* cất các thay đổi đi (kèm ghi chú, có thể gồm tệp mới); mục *Đã cất tạm (n)* gập được, nằm dưới các danh sách khi có stash, liệt kê chúng; stash đang chọn hiện bên phải thay cho diff, với các tệp và *Lấy lại và xoá stash*, *Lấy lại (giữ stash)*, *Xoá*.

### 1.5 Commit và Nhánh

**Commit**: một thanh lọc trải ngang, như Azure DevOps (một vạch chạy dưới thanh và danh sách mờ đi khi git đang tìm): đầu tiên là nhánh (`H.ref`, bất kỳ nhánh hoặc tag nào, hoặc *Mọi nhánh*, chọn từ danh sách lọc được khi gõ), rồi mã commit (`git.show`; khi có mã thì chỉ hiện commit đó, còn chip nhánh và các ô khác mờ đi, giữ nguyên nội dung đã gõ, cho tới khi xoá mã; phần đếm ghi *Commit abc1234* hoặc báo không có commit nào), rồi ô chữ, nút phía trước chọn nó tìm trong nội dung commit (`--grep`), trong tệp hoặc thư mục (một phần bất kỳ của đường dẫn, không phân biệt hoa thường, `file`: `Invoke-Agent`, `agent-e2e/`), hay đoạn code được thêm hoặc bỏ (`-S`, chạy khi Enter); tên hoặc e-mail tác giả (`--author`; gợi ý khi gõ, lấy từ `git.authors`, `shortlog -sne`, người nhiều commit nhất lên trước), và từ ngày, đến ngày (`--since`, `--until`, dạng `YYYY-MM-DD`); mọi ô áp dụng cùng lúc, luôn là chuỗi thường, không phân biệt hoa thường trừ khi tìm code, và tự lọc ngay sau khi ngừng gõ (riêng tìm code thì chờ Enter); phần khớp được tô sáng trong danh sách và trong commit đang xem (chữ trong nội dung commit, tên tác giả, phần đầu của mã; `screen.js` `marks`); số kết quả và *Xoá bộ lọc* ở cuối thanh; Ctrl+F đưa con trỏ vào ô chữ, Esc xoá một ô. Danh sách commit với đồ thị (mỗi nhánh một làn, `screen.js` `graph`), tải thêm từng 100 commit. Chọn một commit: nội dung, tác giả, mã (bấm để sao chép), các tệp nó đổi và diff từng tệp; menu ⋯: tạo nhánh từ đây, chuyển tới commit này, cherry-pick, revert, reset (*giữ thay đổi* hoặc *bỏ hết*, hỏi hai lần).

**Nhánh**: nhánh trên máy, trên remote, và tag; bấm tiêu đề của mỗi nhóm để thu gọn hoặc mở ra (`B.fold`, giữ nguyên trong lúc app còn mở), như cây của Visual Studio; khi đang tìm một nhánh thì mọi nhóm đều mở, để không giấu kết quả nào, và phần khớp trong mỗi tên được tô sáng (`screen.js` `marked`; danh sách trong các menu chọn nhánh cũng vậy). Một nhánh được chọn có các tab **Nội dung**, **Lịch sử**, **So sánh** dưới một dòng gồm tên nhánh, upstream (chữ mờ) và các nút (commit mới nhất là dòng đầu của Lịch sử, không lặp lại phía trên); khi đang ở thư mục con, đường dẫn nằm trên hàng tab. **Nội dung** liệt kê thư mục và tệp của nhánh theo nội dung đã commit, bấm để vào thư mục (đường dẫn phía trên để quay lên), bấm tệp để mở nó ở mục Tệp trên đúng nhánh đó, không checkout gì. Mặc định hiện **Lịch sử** của nó: các commit (tối đa 200), và commit nào được bấm thì hiện các tệp cùng diff bên dưới (× hoặc Esc để đóng; *Mở commit* để sang mục Commit). Tab **So sánh** chỉ chạy khi được mở (nhánh remote so với nhánh đang dùng có thể tới hàng nghìn tệp), so nhánh đó với nhánh đang dùng (hoặc nhánh khác, chọn ở *Gốc so sánh*): hơn và kém bao nhiêu commit, các tệp thay đổi với diff, hoặc danh sách commit. *Chỉ thay đổi của nhánh* chỉ tính những gì nhánh đó đã làm từ lúc hai nhánh tách nhau (`base...head`, như một pull request); *Toàn bộ khác biệt* so thẳng hai nhánh như hiện tại (`base head`), gồm cả những gì nhánh gốc đã đổi trong lúc đó. Từ đây: chuyển sang, merge, rebase, đổi tên, xoá, tạo nhánh mới. Nhánh để so được chọn từ một danh sách lọc được khi gõ (trên máy, trên remote, tag; Enter lấy mục đầu), và nút ⇄ bên cạnh đảo chiều so sánh (`B.flip`): nhánh kia so với nhánh này, các tệp, commit và *hơn · kém* theo chiều đó, được lưu cả khi lùi/tiến. Tab *So sánh* của một tệp cũng có danh sách và nút ⇄ như vậy. Menu nhánh trên thanh có *So sánh dev với…*, mở mục Nhánh ở nhánh đang dùng để chọn nhánh gốc so sánh.

## 2. Vì sao chỉ app đi kèm Glyx mới chạy được git

Đây là lần đầu một trang của plugin làm cho Glyx **chạy một chương trình** trên máy. Mô hình của Glyx (DESIGN.md §12) coi mọi trang plugin là không đáng tin, nên có bốn lớp chặn:

1. **Chỉ gói đi kèm Glyx** (`perm.rs` `check_git`: id `glyx.*`, nạp từ thư mục plugin đi kèm, và khai báo `permissions.git`). Một gói người dùng tự cài không bao giờ có, dù có khai báo.
2. **Trang không chọn thư mục.** Repository là thư mục người dùng chọn trong hộp chọn thư mục của Windows, chỉ mở khi bấm (`git.addRepo`, `frame-calls.js` `ON_CLICK`). Host giữ danh sách (`state\git-repos.json`, của riêng máy này, không đồng bộ) và trang chỉ gọi mỗi repository bằng `id`.
3. **Trang không viết tham số của git.** Nó gọi tên một việc (`git.stage`, `git.checkout`…) kèm giá trị; host ghép lệnh. Mỗi giá trị được kiểm tra (`parse.rs`): đường dẫn phải nằm trong repository (không tuyệt đối, không `..`), một revision là một từ không bắt đầu bằng `-`, không chứa `..` hay `:`. Đường dẫn đi sau `--` hoặc qua stdin và được hiểu đúng từng chữ (`GIT_LITERAL_PATHSPECS`, chỉ cho lệnh nhận đường dẫn của trang). Pathspec duy nhất do host tự viết là `file` của `log`, một phần đường dẫn để tìm: `:(icase)*phần*` sau `--`, các ký tự đại diện của git (`* ? [`) trong chữ của trang được bọc thành một lớp riêng (`[*]`), nên nó chỉ khớp đúng chữ đó, trong repository (`mod.rs` `part_pathspec`); nội dung commit đi qua stdin.
4. **Bản xem thử không đổi gì.** Thẻ trong Widget lab hay trong *Thêm widget* chỉ đọc được; mọi việc ghi trả `READ_ONLY`.

Hai lệnh làm việc trực tiếp với tệp trong thư mục làm việc chứ không qua git (2026-12-21): `git.write` ghi nội dung một tệp người dùng vừa sửa, và `git.openWith` mở một tệp bằng Visual Studio Code hoặc chương trình Windows gán cho loại tệp đó. Cả hai chỉ nhận tệp trong thư mục làm việc (`git::work_file`: nằm trong repository kể cả khi đi qua liên kết, không bao giờ trong `.git`, là tệp thường đang có, không phải liên kết). `git.write` chỉ ghi văn bản (không có byte NUL, UTF-8 hoàn toàn, tối đa 2 MB), giữ nguyên kiểu xuống dòng và BOM của tệp, và ghi qua một tệp tạm bên cạnh rồi đổi tên, nên ghi hỏng thì tệp cũ vẫn nguyên. `git.openWith` chỉ chạy khi có cú bấm (`frame-calls.js` `ON_CLICK`), tìm Code ở chỗ bộ cài của nó đặt, và không bao giờ dùng chương trình mặc định cho loại tệp Windows sẽ chạy (`git::runs`: exe, bat, cmd, ps1, js, vbs, msi, lnk, reg… và tệp không có đuôi): những tệp đó chỉ mở được bằng Code.

Git chạy không cửa sổ, không hỏi trên terminal (`GIT_TERMINAL_PROMPT=0`; mật khẩu do cửa sổ của trình quản lý thông tin đăng nhập hỏi), không mở trình soạn thảo, có giới hạn thời gian (30 giây cho việc đọc, 2 phút cho việc ghi, 10 phút cho mạng) và giới hạn kích thước kết quả (diff 2 MB: quá thì app báo tệp quá lớn và hiện phần đầu). Việc đọc đặt `GIT_OPTIONAL_LOCKS=0`: đọc trạng thái mỗi 3 giây không bao giờ giữ khoá index, nên không cản `git` người dùng đang gõ trong terminal. Mỗi repository chỉ chạy một việc ghi tại một thời điểm.

Chạy git trong một repository là chạy cả hook và cấu hình của repository đó, đúng như khi người dùng tự gõ `git commit` hay mở nó trong một IDE. Vì vậy thư mục phải do chính người dùng chọn, và *Mở trong Explorer* chỉ mở thư mục hoặc trỏ tới tệp: app không bao giờ mở một tệp của repository bằng chương trình nào.

Những gì sẽ chạy khi app tự đọc mỗi 3 giây đều bị tắt ở mọi lần chạy (`run.rs`, 2026-12-16): bộ theo dõi tệp (`-c core.fsmonitor=false`, `status` sẽ chạy nó), công cụ diff bên ngoài và bộ chuyển văn bản (`--no-ext-diff --no-textconv` cho `diff`, `show`, `log`, `diff-tree`…), và việc kiểm chữ ký trong lịch sử (`-c log.showSignature=false`, vốn sẽ chạy `gpg`). Một repository do người khác tạo không chạy gì của họ chỉ vì được xem. Những gì chạy khi người dùng làm một việc (hook của commit, credential helper của fetch, filter của checkout như Git LFS) vẫn chạy, như mọi git client. Git chạy bằng tiếng Anh (`LC_ALL=C`): app đọc một phần những gì nó nói. Quá thời hạn thì git và mọi tiến trình nó khởi động bị dừng cùng lúc (một Windows job); thời hạn ghi là 10 phút vì commit chạy hook.

Một hunk được stage, bỏ stage hay bỏ đi từ diff trang đã đọc; diff không phải UTF-8 trọn vẹn (`exact: false`) đã bị thay các byte lạ, nên không có nút theo từng hunk (chỉ cả tệp), tệp đổi tên, chép hay đổi mode cũng vậy. Stash chỉ bị bỏ, áp dụng hay pop theo số thứ tự khi số đó vẫn trỏ đúng stash trang đã đọc (`oid`), và phần chi tiết liệt kê cả các tệp mới nó giữ (cha thứ ba).

## 3. `host.git` (nội bộ, không có trong `glyx-sdk.d.ts`)

| Gọi | Nhận | Trả |
|---|---|---|
| `repos()` | | `{ git, repos: [{ id, name, path, missing }] }`; `git` là phiên bản, `null` khi máy chưa cài |
| `addRepo()` | (hộp chọn thư mục, khi bấm) | `{ repo }`, `{ cancelled: true }`, hoặc `NOT_FOUND` khi thư mục không thuộc repository nào |
| `removeRepo({ repo })` | | bỏ khỏi danh sách; thư mục không bị đụng tới |
| `status({ repo })` | | `{ branch, oid, upstream, ahead, behind, gone, stashes, files: [{ path, orig?, x, y, conflict? }], more, doing }` |
| `diff({ repo, of, paths, … })` | `of`: `work`, `index`, `untracked`, `commit` (+`commit`), `range` (+`base`, `head?`, `mergeBase?`); `context`, `ignoreSpace` | `{ text, cut }` |
| `stage` / `unstage({ repo, paths \| all })`, `discard({ repo, paths, untracked })` | | |
| `apply({ repo, patch, to, reverse })` | một đoạn, vào `index` hoặc `work` | |
| `commit({ repo, message, amend })` | | `{ id }` |
| `branches({ repo })` | | `{ branches: [{ name, kind, id, upstream?, ahead, behind, gone?, time, current?, author, subject }], remotes }` |
| `checkout({ repo, ref, track?, detach?, create? })`, `branch({ repo, do, name, … })` | `do`: `create`, `rename`, `delete`, `deleteRemote` | |
| `act({ repo, do, ref?, mode? })` | `do`: `merge`, `rebase`, `cherry-pick`, `revert`, `reset`, `abort`, `continue` | `{ said }` |
| `sync({ repo, do, how?, force? })` | `do`: `fetch`, `pull`, `push` (lần push đầu đặt upstream trên `origin`; `force` là `--force-with-lease`) | `{ said }` |
| `log({ repo, ref?, all?, base?, skip?, limit?, paths? \| file?, search?, author?, code?, since?, until? })` | | `{ commits: [{ id, parents, author, email, time, refs, subject }], more }` |
| `show({ repo, commit })` | | commit đầy đủ và `files: [{ path, orig?, status, added, deleted }]` |
| `compare({ repo, base, head?, mergeBase? })` | | `{ files, ahead, behind }` |
| `tree({ repo, ref?, path? })` | | `{ entries: [{ name, kind, size }], more }` |
| `file({ repo, ref?, path })` | | `{ text, size, binary, cut, exact }` |
| `blame({ repo, ref?, path })` | | `{ commits: { id: { author, time, summary } }, lines: [[id, text]], cut }` |
| `summary({ repo })` | | `{ branch, branches, remotes, tags, files, size, commits, disk, last, remote }` |
| `authors({ repo, all? })` | | `{ authors: [{ name, email, commits }] }` |
| `branchStats({ repo, base? })` | | `{ base, branches: [{ name, kind, id, author, time, behind, ahead }] }` |
| `write({ repo, path, text })` | a text file of the working folder | `{ size }` |
| `ignore({ repo, paths })` | `.gitignore` lines, then `rm --cached` | |
| `openWith({ repo, path, with })` | `with`: `code` or `default`; on a click | |
| `stash({ repo, do, index?, message?, untracked? })` | `do`: `list`, `save`, `apply`, `pop`, `drop` | |
| `open({ repo, path? })` | | mở thư mục, hoặc trỏ tới tệp, trong Explorer |

Git từ chối thì lời gọi báo `FAILED` với đúng lời của git (bỏ các dòng `hint:`); giá trị sai là `BAD_ARGS`; không có git hoặc repository không còn là `NOT_FOUND`; quá giờ là `TIMEOUT`.

## 4. Chi phí

Không có gì chạy nền: không luồng riêng, không theo dõi thư mục. Thẻ đọc trạng thái theo `refresh` của nó và chỉ khi trang đang mở; màn hình đọc 3 giây một lần theo đồng hồ của host (`host.onTick`), vốn dừng khi không ai nhìn. Một lần đọc không đổi gì thì không vẽ lại gì (`store.js` so kết quả với lần trước). Đo trong app thật với chính repository này (64 tệp đang sửa, 2026-12-15): `status` 45 ms, diff một tệp 43 ms, 91 commit 82 ms, 17 nhánh và tag 75 ms.

## 5. Chưa làm

- Clone và `git init`; quản lý remote; tạo và đẩy tag.
- Xử lý xung đột ngay trong app (hiện chỉ liệt kê tệp xung đột; sửa trong trình soạn thảo rồi thêm vào commit).
- Thêm từng dòng (hiện là từng đoạn); chọn nhiều tệp cùng lúc; xem dạng cây thư mục; tô màu cú pháp.
- Blame và lịch sử của một tệp (`log` đã nhận `paths`, chưa có giao diện).
- Mở tệp trong trình soạn thảo người dùng chọn; kéo để đổi độ rộng hai cột.
- Theo dõi thư mục để vẽ lại ngay khi tệp đổi, thay cho đọc mỗi 3 giây.
