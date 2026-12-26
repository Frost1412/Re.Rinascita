# ✦ RE.RINASCITA ✦

### *Trường ca tái sinh trên tấm lụa vi điểm*

![RE.Rinascita — Kỷ Nguyên Đại Tái Sinh](./assets/readme/banner.jpg)

> *“Hỡi những linh hồn hằng mơ về bình minh trên đỉnh tháp cẩm thạch Firenze,*\
> *xin hãy nghiêng tai lắng nghe tiếng sóng đại dương gõ nhịp thuở khai thiên.*\
> *Nơi cát bụi vô hình hóa thành lục địa ngọc bích,*\
> *nơi bốn giống loài phàm trần nâng đuốc xua tan đêm trường trung cổ,*\
> *và giữa muôn vì tinh tú, chính Ngài — Đấng Tạo Hóa — cầm chiếc thước vàng đo định vận mệnh nhân gian.”*

[![Triển khai](https://github.com/Frost1412/Re.Rinascita/actions/workflows/deploy.yml/badge.svg)](https://github.com/Frost1412/Re.Rinascita/actions/workflows/deploy.yml)

## [▶ Chơi ngay trong trình duyệt](https://frost1412.github.io/Re.Rinascita/)

Không cài đặt, không đăng ký. Mở liên kết, chọn một lục địa, và thế giới bắt đầu thở.

**RE.Rinascita** (*Sự Tái Sinh*) là một game mô phỏng đấng tạo hóa. Ngài nặn đất, gieo rừng, thả muông thú, giáng thiên thạch. Phần còn lại do thế giới tự viết: bốn chủng tộc dựng làng, yêu nhau, học hành, buôn bán, phản bội và gây chiến, từ ngọn lửa trại đầu tiên tới những siêu đô thị tinh quang.

Cả thế giới ấy viết bằng JavaScript thuần và HTML5 Canvas, **không dùng một thư viện nào**. Cư dân, mái ngói, tiếng búa và bản nhạc nền đều do mã nguồn vẽ nên và tấu lên.

**Mục lục:** [Có gì mới](#-có-gì-mới) · [Năm phút đầu tiên](#-năm-phút-đầu-tiên) · [Điều khiển](#-mật-lệnh-của-đấng-tạo-hóa) · [Thế giới](#-sáu-chương-của-thế-giới) · [Dưới nắp máy](#-dưới-nắp-máy) · [Chạy và kiểm nghiệm](#-chạy-và-kiểm-nghiệm) · [Tài liệu](#-tài-liệu)

---

## ✨ Có gì mới

### Tháng 12/2026: thành phố biết sống

![Chiều tối ở Rivervale: dân làng tụ quanh lửa trại, trò chuyện bằng bong bóng cảm xúc](./assets/readme/evening.jpg)

*Chiều tối ở Rivervale, hạt giống `4242`. Mọi hình trong trang này đều do chính bộ máy của game vẽ ra.*

Trước bản này, cư dân đứng ngây ra giữa hai việc, ngủ giữa trưa và làm lụng trong bóng tối. Giờ họ có một đời sống:

- **Họ có nhau.** Bạn bè dừng lại trò chuyện, trẻ con chơi đuổi bắt, vợ chồng dạo phố. Cả làng reo mừng đám cưới và cúi đầu trước tang lễ.
- **Họ có buổi tối.** Chiều xuống, dân làng tụ quanh lửa trại hay tửu quán để ăn uống, nhảy múa, rồi về nhà ngủ.
- **Họ bước đi thật.** Tốc độ đều, bước chân khớp quãng đường, đi thẳng và đi tới nơi.
- **Thế giới có một chiếc đồng hồ duy nhất.** Ánh sáng, giờ ngủ, sói đêm, tiếng dế và nhạc bình minh cùng theo một ngày dài 108 giây.
- **Tai nghe được thế giới.** Tiếng búa, tiếng gươm, tiếng cười và tiếng mưa nổi rõ trên nền nhạc. Một bản nhạc đi suốt ngày đêm, chỉ thay dàn nhạc cụ khi trời đổi sắc.
- **Mười sáu lỗi logic đã được sửa.** Trinh sát nay thật sự đi trinh sát, chiến thuyền đợi đủ quân mới nhổ neo, đạo quân đánh xa biết quay về trước khi đói lả.

![Đêm ở Rivervale: đuốc của người gác và lửa trại giữa phố](./assets/readme/night.jpg)

*Cùng thành phố ấy lúc đêm xuống. Người gác cầm đuốc đi tuần, lửa trại vẫn chưa tàn.*

| Số đo | Trước | Sau |
| :--- | ---: | ---: |
| Đứng không khi đang thức | 1,5–1,6 % | **0,4 %** |
| Quay đầu giữa đường, mỗi phút đi bộ | 26,2 | **11,2** |
| Thời gian bầu bạn, biểu lộ cảm xúc | 0 % | **22–24 %** |
| Ngủ giữa ban ngày | 53–56 % | **0 %** |
| Tử vong vì bạo lực và đói, trên 100 năm-người | 0,65 | **0,51** |
| Thời gian giai điệu bị chìm khi giao tranh | 57–75 % | **1–5 %** |

Nguyên nhân, cách sửa và cách đo của từng mục: [`docs/living-npcs.md`](./docs/living-npcs.md).

<details>
<summary><b>Cũng trong tháng 12/2026: những lớp nền đã đổi</b></summary>

- **Âm thanh và hình ảnh:** 93 âm hiệu và 32 nhạc cụ tự tổng hợp, bản đồ ánh sáng ban đêm, thời tiết, vết cháy và hố thiên thạch lưu lại trên mặt đất.
- **Trí tuệ văn minh:** hòa ước có điều khoản, chính thể, ngân khố, hiệp ước, lòng trung thành của từng người và hội đồng quốc gia biết học.
- **Bộ não học tăng cường:** cư dân tự chọn việc và rút kinh nghiệm từ hệ quả.
- **Kỷ Nguyên Đại Tái Sinh (`v27.0`):** nhân vật quay mặt bốn hướng, 31 loài sinh vật mang hình hài mới, công trình trải nhiều ô đất, đường làng lát đá, họa tiết `32 px`.

</details>

---

## 🕯 Năm phút đầu tiên

1. **Chọn lục địa.** Có 16 mẫu, từ Quần Đảo tới Long Đảo. Đổi hạt giống nếu chưa ưng: bản đồ xem trước hiện ngay.
2. **Tìm một ngôi làng** rồi lăn chuột phóng gần. Một ngày chỉ dài 108 giây ở tốc độ `1×`: đợi trời ngả chiều, lửa trại sẽ đông dần.
3. **Nhấn `I` rồi bấm vào một người.** Xem họ tên gì, yêu ai, mơ điều gì, có còn trung thành với nhà vua không.
4. **Nhấn `3`** để thời gian chảy nhanh gấp năm, rồi mở **Biên Niên Sử**. Bấm vào một sự kiện, ống kính bay thẳng tới nơi nó xảy ra.
5. **Can thiệp.** Ban phước, trồng rừng, thả một con rồng, hoặc mở học phái **Đại Họa** xem họ dập lửa cứu phố thế nào.

---

## ⌨ Mật lệnh của Đấng Tạo Hóa

*Trong game, nhấn `?` để mở bảng đầy đủ.*

| Thao tác | Phím / chuột |
| :--- | :--- |
| Ban quyền năng đang chọn | Chuột trái, giữ để kéo |
| Di chuyển góc nhìn | `W A S D`, phím mũi tên, chuột phải / giữa, hoặc `Space` + kéo trái |
| Phóng to, thu nhỏ | Con lăn, `+` / `-`, hoặc chụm hai ngón tay |
| Thu trọn đại lục | `R` |
| Dừng / chạy thời gian | `P` |
| Tốc độ `1×` / `2×` / `5×` | `1` / `2` / `3` |
| Bàn tay ngao du · Soi xét một linh hồn | `H` · `I` |
| Cọ nhỏ hơn / lớn hơn | `[` / `]` |
| Lưới tọa độ · Chế độ chụp ảnh (ẩn giao diện) | `G` · `F` |
| Bật / tắt hiệu ứng âm thanh · nhạc nền | `M` · `B` |
| Âm lượng Tổng · Hiệu ứng · Nhạc · Âm nền | *Menu* → thanh trượt |
| Đóng bảng đang mở | `Esc` |

---

## 📜 Sáu chương của thế giới

*Mỗi chương mở đầu bằng điều đáng biết nhất. Bấm vào mục gập để đọc trọn luật chơi.*

### Ⅰ. Khai thiên lập địa

![Bản đồ đại lục, năm thứ 58](./assets/readme/world.jpg)

Mỗi thế giới sinh từ một **hạt giống**. Cùng hạt giống, cùng số bước, ắt cùng một lịch sử; hình ảnh và âm thanh không bao giờ làm lệch dòng vận mệnh ấy. Đại lục có bốn mùa, sóng vỗ bờ, dung nham gặp nước hóa đá, đom đóm đêm hè và tuyết rơi mùa đông.

<details>
<summary><b>16 lục địa, địa hình và lịch của thế giới</b></summary>

- **Lục địa cổ điển:** Lục Địa, Quần Đảo, Siêu Lục Địa, Sa Mạc.
- **Kỳ quan hình tượng:** Long Đảo 🐉, Tâm Đảo ♥, Tinh Đảo ✦, Kim Tinh ★, Tam Sắc ❖, Cốt Đảo 💀, Hoàng Miện ♛, Nguyệt Đảo ☾, Điệp Đảo 🦋, Quy Đảo 🐢, Thánh Kiếm ⚔, Linh Miêu 🐱.
- **Địa hình `32 px`:** các vùng đất giao nhau theo đường viền hữu cơ, không theo ô vuông. Nước lấp lánh, sóng vỗ và dung nham rực sáng chuyển động liên tục.
- **Công trình chiếm đất thật:** Tòa Thị Chính, thánh điện hay pháo đài trải nhiều ô, người qua đường phải đi vòng.
- **Đường làng đổi theo thời đại:** đường đất, rồi đá cuội, rồi đá phiến. Mỗi chủng tộc một sắc đá.
- **Lịch:** một năm là 120 nhịp, một mùa 10 năm, một thời đại 30 năm, chạy đồng bộ ở mọi tốc độ.
- **Ba ngôn ngữ:** Việt, Anh, Ý.

</details>

### Ⅱ. Bốn chủng tộc, bốn đạo lý sống

![Bốn chủng tộc](./assets/readme/civ.jpg)

Bốn chủng tộc tiến hóa qua **6 thời kỳ (`T1 → T6`)** với **90 công trình**. Mỗi giống loài chọn đất lập quốc theo bản tính và sống theo đạo lý riêng.

| Chủng tộc | Đất lập quốc | Sáu thời kỳ | Đạo lý sống |
| :--- | :--- | :--- | :--- |
| **🧑 Con Người** | Đồng cỏ thoáng | Bộ Lạc → Kỹ Nghệ Đá → Lâu Đài → Phục Hưng Cơ Khí → Công Nghiệp → **Cyberopolis** | Có cối xay và chợ sớm một thời kỳ. Yếu thế thì nộp cống đổi hòa ước, nguy thì cầu viện đồng minh trước tiên |
| **🧝 Tiên Tộc** | Rừng già | Rễ Cây → Rừng Thì Thầm → Cung Bạc → Thánh Điện Tinh Tú → Quang Học → **Starlight Harmony** | Không phá rừng mở đường. Đốn một gốc cây là nợ rừng một mầm xanh, và món nợ ấy luôn được trả |
| **⚒ Người Lùn** | Sườn núi đá | Hang Đá → Đúc Đồng → Cổ Tự → Hơi Nước → Cơ Giáp → **Plasma Bastion** | Đào thẳng vào mạch quặng, luyện sắt dư thành vàng, nhưng không đụng tới số sắt dành cho thời đại mới |
| **👹 Tộc Orc** | Đất cháy | Xương Đá → Trống Chiến → Thép Đen → Đế Chế Đỏ → Chiến Xa → **Blood Crystal** | Sinh ra để xưng bá. Giữa hai mùa **WAAAGH!**, những toán cướp nhỏ đi săn chiến lợi phẩm |

<details>
<summary><b>Tị nạn, thuộc địa, rừng xanh và đại dương</b></summary>

- **Một dân tộc sống lâu hơn thành trì của nó.** Khi thành cuối cùng sụp đổ, người tị nạn tháo chạy và dựng lại quê hương ở đất mới. Thuộc địa mang theo học thuyết, huyết thù và dòng dõi của mẫu quốc.
- **Khóa bảo tồn rừng.** Khi quanh làng còn dưới 14 ô rừng, lệnh đốn gỗ tự dừng và thợ rừng chuyển sang trồng mới.
- **Hạm đội.** Thuyền đánh cá, thuyền buồm ba cột chở đoàn khai hoang vượt biển, và chiến thuyền đổ bộ nã đại bác dọn bãi. Mỗi chủng tộc một kiểu đóng thuyền.

</details>

### Ⅲ. Linh hồn cư dân

Đây là trái tim của RE.Rinascita. Mỗi người có một trong 16 tính cách, một nghề, một gia đình, những người thân thiết, một **lòng trung thành** với quân vương và một **ước nguyện** riêng. Cứ vài giây họ lại tự chọn việc cho mình, và **học từ hệ quả**.

Người thời hồng hoang chỉ thấy xa `3,5` ô và tháo chạy quá muộn. Người thời tinh quang thấy xa `11` ô, hiếm khi sai lầm, và dám bất tuân chiếu chỉ trái với lòng mình.

<details>
<summary><b>Sinh tồn và nghề nghiệp</b></summary>

- Quân vương ban một trong **7 sắc lệnh**. Làng lập bảng việc cho **10 nghề**, tay nghề từ `Lv.1` tới `Lv.5`, có sư phụ, công hội, gia tộc và thánh vật truyền đời.
- **Học giả** nghiên cứu trong thư viện và đẩy làng sang thời kỳ mới. **Thầy thuốc** tìm tới người bệnh. **Đội chữa cháy** dập lửa trong phố.
- Người nhiễm dịch tự cách ly ra ngoại ô, người lành giữ khoảng cách.
- Gặp rồng, dân thường chạy vào nơi trú ẩn. Gặp bầy sói tràn vào phố, làng dựng dân quân.
- Trẻ thơ không bao giờ bị bắt lính hay ép lên ngôi. Cha mẹ che chở con chạy trú ẩn.

</details>

<details>
<summary><b>Bộ não biết học</b></summary>

- Mỗi 3–5 giây, cư dân chọn một trong **9 ý định**: theo chiếu chỉ, kiếm ăn gần nhà, săn xa, xây dựng, nghỉ, trú ẩn, chiến đấu, giao tranh từ tháp, hay theo đuổi ước mơ. Phản xạ sống còn như tránh lửa, ăn và ngủ luôn đứng trên bộ não.
- **Văn hóa truyền đời:** làng giữ một trí nhớ chung. Trẻ sơ sinh thừa hưởng từ `0 %` ở `T1` tới `95 %` ở `T6`; lửa trại, thư viện và học viện giúp văn hóa học nhanh hơn. Từ `T2`, mỗi cái chết là một bài học máu 💡 cho người xung quanh.
- **Ý chí tự do (`T5 → T6`):** kẻ hiếu hòa giữa Tổng lực chiến tranh có thể bất tuân ✦, nhưng không bao giờ khi làng đang bị tấn công.
- **Trực giác:** từ `T3`, một mạng nơ-ron nhỏ `12 → 16 → 9` góp thêm linh cảm. Nó được huấn luyện ngoại tuyến và bị kẹp để không lấn át tình huống thật.

</details>

<details>
<summary><b>Lòng trung thành và ước nguyện</b></summary>

- **Lòng trung thành (`0 → 100`)** đổi theo cơn đói, thuế má, chiến tranh, lễ hội và tài cầm quyền. Dưới `20`, người ta có thể bỏ xứ. Dưới `45`, người ta có thể theo khởi nghĩa.
- **Chín ước nguyện** mở dần theo thời đại: chu cấp cho gia đình, lập gia đình, báo thù (`T1`); thám hiểm (`T2`); thành bậc thầy, rèn thánh vật, lập thuộc địa (`T3`); leo lên hàng quý tộc, đoạt ngai vàng (`T5`).
- **Ký ức xã hội:** mỗi người nhớ bốn gương mặt thân thiết nhất và cưới người hợp mình nhất. Vợ chồng bị chia cắt giữa hai làng sẽ tìm cách đoàn tụ.
- Từ `T5`, bậc hiền triết bất mãn có thể dâng sớ phản đối chiếu chỉ 📜.

</details>

<details>
<summary><b>Đêm hồng hoang</b></summary>

Từ chạng vạng, **ba đợt sói lớn** nối nhau rình quanh những ngôi làng `T1` và vồ người đi lẻ, tới sáng mới rút. Làng `T2` thỉnh thoảng mới bị rình; từ `T3`, tường thành và phố xá sáng đèn giữ thú hoang ở xa. Làng dưới bốn người được tha.

</details>

### Ⅳ. Chiến tranh và quyền lực

Không ai khởi binh vô cớ. Các vương quốc đánh **vì đất, vì vàng, vì báo thù hay vì thời cơ**, và biết cân nhắc thắng bại trước khi xuất quân. Kẻ kiệt sức thì cầu hòa, kẻ thắng thì ra giá.

<details>
<summary><b>5 binh chủng, 20 chiến thuật, 6 học thuyết thủ</b></summary>

- **Binh chủng:** 🛡️ Tiên Phong (đỡ tên tháp), 🏹 Xạ Thủ (bắn xa và tự lùi), 🐎 Kỵ Binh (tạt sườn), 💣 Công Thành (phá tường và tháp), ✨ Chiến Pháp (hồi máu, làm chậm địch).
- **Chiến thuật Con Người:** Đội Hình Khiên Giáo, Gọng Kìm Kỵ Binh, Pháo Kích Công Thành, Thập Tự Hoàng Gia, Đổ Bộ Hải Quân.
- **Chiến thuật Tiên Tộc:** Mưa Tên Bạc, Phục Kích Bóng Rừng, Ám Sát Thủ Lĩnh, Vây Hãm Trăng Khuyết, Bão Ma Pháp Tinh Quang.
- **Chiến thuật Người Lùn:** Bức Tường Thép, Công Binh Phá Hầm, Pháo Cổ Tự Tầm Xa, Búa Đe Nghiền Nát, Thiết Giáp Xung Kích.
- **Chiến thuật Orc:** Làn Sóng WAAAGH!, Biệt Kích Đốt Phá, Mũi Nhọn Cuồng Chiến, Bầy Sói Cắn Hậu, Chiến Ca Huyết Tế.
- **Phòng thủ:** Tử Thủ Pháo Đài, Xuất Thành Phản Công, Du Kích Tiêu Hao, Tổng Động Viên Dân Quân, Sơ Tán Phân Tán, Cầu Viện Liên Minh.
- Quân đội có trinh sát, lương thảo và sĩ khí. Vỡ trận thì treo cờ trắng.
- Thành thất thủ sẽ **đổi cờ**, giữ lại dân sống sót và quân đồn trú.

</details>

<details>
<summary><b>Ngoại giao, hòa ước và hiệp ước</b></summary>

- **Ước lượng sức mạnh:** `T1 → T2` chỉ đoán mò với sai số `±40 %`. Từ `T3`, tin trinh sát cho con số sát thực rồi mờ dần. Từ `T5`, tính cả đồng minh của đối phương.
- **Chọn mục tiêu:** từ `T3`, cân lợi ích × cơ hội thắng ÷ khoảng cách. Một thành giàu mà yếu đáng đánh hơn một thành gần mà mạnh.
- **Hòa ước có giá:** cống nạp một lần hay hằng năm, cắt nhượng một thành biên giới, hoặc hòa trắng, kèm một thời hưu chiến.
- **Hiệp ước mở dần:** bất tương xâm (`T2`), liên minh phòng thủ (`T3`), hôn nhân hoàng tộc (`T4`), chư hầu (`T5`).
- **Bội ước** mất lòng tin với cả thiên hạ. **Huyết thù** chỉ nguôi sau một cuộc hưu chiến thật dài.

</details>

<details>
<summary><b>Chính thể, ngân khố và hội đồng quốc gia</b></summary>

- **10 chính thể**, từ tù trưởng bộ lạc tới cộng hòa thương nhân, giáo hội tinh tú và đế chế bầy đàn. Chính thể định luật kế vị, nguy cơ đảo chính và sức chịu thuế.
- **Ngân khố** thu thuế, trả lương quân và nuôi công trình công. Lính không được trả lương thì mất sĩ khí.
- **Chiếm đóng có hậu quả:** tỉnh bị chiếm mang bất ổn, do một tổng đốc cai quản. Bất ổn nguôi dần, hoặc bùng thành khởi nghĩa.
- **Hội đồng quốc gia:** từ `T4` chấm điểm 7 chiếu chỉ theo nhu cầu của thành. Từ `T5`, hội đồng tự học xem quốc sách nào có kết quả.
- Mọi biến cố đều vào **Biên Niên Sử** và được lưu cùng thế giới.

</details>

### Ⅴ. Đại điển sinh vật và quyền năng

![Đại điển sinh vật](./assets/readme/bestiary.png)

**31 loài** sống bên bốn chủng tộc: 14 muông thú và gia súc, 9 sinh linh huyền thoại và bất tử, 8 chúa tể như **Rồng**, **Kraken**, **Hydra** hay **Phượng Hoàng** tái sinh từ tro tàn. Trên thanh công cụ là **67 quyền năng** thuộc sáu học phái: Kiến Tạo, Tài Nguyên, Vương Quốc, Sinh Vật, Huyền Thoại, Đại Họa.

<details>
<summary><b>Bản năng của muôn loài</b></summary>

- **Bầy đàn:** sói dồn chung về một mồi. Một con cừu thấy hiểm, cả đàn cùng chạy.
- **Dũng khí:** sói lẻ rút lui trước đám đông. Chúa tể không bao giờ bỏ chạy.
- **Lãnh địa:** hươu quanh quẩn trong vùng sống. Rồng bị mang đi xa sẽ bay về hang.
- **Sinh cảnh:** cá mập và hải xà ở biển sâu, cua không rời bờ. Muông thú sinh sôi theo cặp và không vượt sức chứa của đất.
- **Tính khí riêng:** Kraken đánh chìm thuyền. Bộ Xương mạnh lên trong đêm và tìm bóng râm khi trời sáng. Mộc Tinh trừng phạt kẻ đốn cây trong lùm của nó. Kỳ Lân che chở cừu non.
- **Săn bắn:** thợ săn mang thịt về làng, nhưng tha cho loài đã chạm ngưỡng tuyệt chủng.

</details>

<details>
<summary><b>Soi xét và lưu giữ</b></summary>

- **Inspector** cho thấy gia đình, nghề, sĩ khí, lòng trung thành và ước nguyện của từng người; chính thể, ngân khố và hiệp ước của từng thành. Có thể đổi tên (`✎`) và đánh dấu yêu thích (`★`).
- **Tự động lưu** mỗi 60 giây. Bản lưu giữ cả trí nhớ đã học, hiệp ước, sổ chiến tranh và ước nguyện, và đọc được mọi phiên bản lưu cũ.

</details>

### Ⅵ. Thanh âm và ánh sáng

Không có tệp âm thanh nào trong kho mã này. **93 âm hiệu với 334 biến thể** và **32 nhạc cụ** được tổng hợp ngay trên máy người chơi, nên trăm nhát rìu không nhát nào giống nhát nào. Một nhạc sĩ bằng mã soạn nhạc theo những gì ống kính đang thấy: bình yên, mùa đông, biển khơi, lễ hội, giao tranh hay tang thương.

<details>
<summary><b>Âm thanh và nhạc nền</b></summary>

- **Âm theo vị trí:** tiếng búa, tiếng trò chuyện và tiếng cười vang lên từ đúng nơi ống kính nhìn tới, đông vui theo số người trong khung hình.
- **Âm nền nổi:** gió, biển, lửa và mưa lặp mà không lộ mối nối. Tuyết rơi trong im lặng.
- **11 cảnh nhạc.** Bình minh, ban ngày và đêm chung một bản nhạc; các cảnh êm chung một chủ đề giai điệu.
- **Nhạc theo thời đại và chủng tộc:** từ trống bộ lạc ở `T1` tới âm sắc tinh tú ở `T6`. Mỗi chủng tộc một điệu thức và nhạc cụ dẫn riêng.
- **Khúc nhạc biến cố** cho thời đại mới, tuyên chiến, hòa ước, đăng quang và quốc tang.

</details>

<details>
<summary><b>Hiệu ứng hình ảnh</b></summary>

- **Đêm thật sự tối.** Lửa, đuốc, cửa sổ, dung nham và phép thuật rọi thành những vũng sáng.
- **Dấu tích trên mặt đất:** vết cháy, hố thiên thạch, vết nứt động đất, phai dần theo thời gian.
- **Thời tiết** theo mùa và địa hình: mưa, tuyết, lá bay, sương mù, bóng mây trôi.
- **Quyền năng có ba hồi:** báo trước, va chạm, dư âm.
- **Dịu mắt:** chớp sáng có giới hạn và dưới 3 lần mỗi giây. Game tôn trọng cài đặt *giảm chuyển động* của hệ điều hành.

</details>

---

## ⚙ Dưới nắp máy

Một thế giới 120 × 120 ô chạy 20 nhịp mỗi giây. Với khoảng 260 cư dân, mỗi nhịp mô phỏng tốn chừng **1,8 ms** trong ngân sách 50 ms (đo bằng Node trên máy phát triển, ba thế giới chạy song song).

| Phần | Mã nguồn trong `js/` |
| :--- | :--- |
| **Cư dân và sinh vật** | `entity.js` (hành vi), `social.js` (đời sống thường nhật), `mind.js` (trung thành, ước nguyện), `rlBrain.js` + `rlMlp.js` (bộ não học), `race.js`, `beastPressure.js` |
| **Làng và đế chế** | `simulationAI.js`, `village.js`, `building.js`, `techTree.js`, `diplomacy.js`, `treaties.js`, `statecraft.js`, `council.js`, `warfare.js`, `vessel.js` |
| **Thế giới** | `world.js`, `terrainGenerator.js`, `dayClock.js` (đồng hồ ngày đêm), `simContext.js` (ngẫu nhiên theo hạt giống), `pathfinding.js`, `godPowers.js`, `saveManager.js` |
| **Hình ảnh** | `renderer.js`, `render/` (nhân vật, công trình, đường sá, chuyển động), `art/` (xưởng họa bằng mã), `vfx.js` + `vfx/` (hạt, ánh sáng, thời tiết) |
| **Âm thanh** | `audio.js` (bàn trộn), `sfxBank.js` + `audioDsp.js` (âm hiệu), `musicComposer.js` + `musicSynth.js` + `audioMusic.js` (nhạc), `audioAmbience.js` (âm nền) |
| **Vỏ ngoài** | `main.js`, `engine.js`, `input.js`, `camera.js`, `title/`, `i18n.js` |

**Ba nguyên tắc của mã nguồn:**

1. **Không phụ thuộc.** Không thư viện, không bước biên dịch. Chỉ phông chữ được tải từ Google Fonts; ngoài huy hiệu ở màn hình chào, mọi hình ảnh trong game đều vẽ bằng mã.
2. **Tất định.** Mô phỏng chỉ dùng bộ ngẫu nhiên có hạt giống. Có bài kiểm nghiệm xác nhận thế giới chạy *có* và *không có* hiệu ứng cho kết quả y hệt.
3. **Đo rồi mới tin.** Mỗi thay đổi hành vi được đo trên nhiều thế giới, qua hàng chục tới hàng trăm năm, trước và sau.

---

## 🛠 Chạy và kiểm nghiệm

Game dùng ES Modules nên cần một máy chủ cục bộ:

```bash
git clone https://github.com/Frost1412/Re.Rinascita.git
cd Re.Rinascita
python -m http.server 8080
```

Rồi mở `http://localhost:8080`.

Chạy **489 bài kiểm nghiệm** (CI dùng Node 24, không cần `npm install`):

```bash
npm test
```

<details>
<summary><b>Công cụ đo và phòng thử nghe</b></summary>

| Việc | Lệnh |
| :--- | :--- |
| Đo hành vi và sức khỏe cư dân qua 100 năm | `node tools/npcSoak.mjs --seeds 31-34 --years 100 --jobs 4 --out npc.json` |
| Đo chiến tranh, hòa ước, nội loạn qua 400 năm | `node tools/civSoak.mjs --seeds 11-22 --years 400 --out soak.json` |
| Đo tử vong theo từng thời kỳ | `node tools/rlSoak.mjs --seeds=4 --years=50` |
| Huấn luyện lại trực giác, bản rút gọn | `npm run train:rl:quick` |
| Nghe thử âm hiệu, nhạc nền | mở `tools/sfx-lab.html`, `tools/music-lab.html` qua máy chủ cục bộ |
| Đo hiệu năng trong Console trình duyệt | `window.reRinascita.runBenchmark(200, 100)` |

`npm run train:rl` là bản huấn luyện đầy đủ và chạy nhiều ngày.

</details>

**Triển khai:** mỗi lần đẩy lên `main`, [quy trình này](./.github/workflows/deploy.yml) chạy toàn bộ kiểm nghiệm rồi mới công bố lên GitHub Pages. Với bản sao của riêng bạn, vào **Settings → Pages** và chọn **Source: GitHub Actions**.

---

## 📚 Tài liệu

| Tài liệu | Nội dung |
| :--- | :--- |
| [`docs/living-npcs.md`](./docs/living-npcs.md) | Đời sống cư dân, đồng hồ ngày đêm, 16 lỗi logic, cân bằng âm lượng |
| [`docs/npc-review.md`](./docs/npc-review.md) | Rà soát hành vi NPC và huấn luyện lại bộ não |
| [`docs/civ-soak.md`](./docs/civ-soak.md) | Văn minh qua 400 năm, trước và sau |
| [`docs/audio-overhaul.md`](./docs/audio-overhaul.md) · [`docs/music-system.md`](./docs/music-system.md) | Xưởng âm hiệu và bộ soạn nhạc |
| [`docs/vfx-overhaul.md`](./docs/vfx-overhaul.md) · [`docs/sfx-vfx-upgrade.md`](./docs/sfx-vfx-upgrade.md) | Hiệu ứng hình ảnh và kế hoạch nâng cấp |
| [`decisions.md`](./decisions.md) | Nhật ký quyết định thiết kế, kèm lý do |

---

<p align="center">
  <em>“Fiat Lux, Et Ex Cinere Rinascitur Mundus — Ánh sáng bừng lên, và từ tro tàn, thế giới lại hồi sinh.”</em><br/>
  <strong>✦ Xin mời Ngài viết tiếp khúc tráng ca của riêng mình ✦</strong>
</p>
