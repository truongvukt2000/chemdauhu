# Đặc tả dựng lại theo video gốc

Nguồn: video người chơi về đích không mất miếng nào (`HClhoylGfFg`, 73 giây) và video thứ hai của cùng trò chơi (`6KCvQQ8_mWs`) để xem cảnh bị cắt, cảnh thua và cảnh thắng khi đậu đã sứt. Số liệu đọc từ 1.816 khung hình (30 khung mỗi giây) và đường bao âm thanh. Toàn bộ mô hình, ảnh, chữ và âm thanh trong dự án này đều tự dựng lại từ đầu, không lấy tệp nào từ trò chơi gốc.

Giờ chơi `t` = giờ video − 0,8 giây. Một đơn vị trong cảnh = 10 cm.

## 1. Luật

- Chạy 60 giây, 300 cm. Đậu tự tiến về phía đầu bếp, người chơi chỉ né trái phải.
- Thanh trên cùng: phần trăm đậu còn lại (`100.0 %`), vạch tiến độ dài hết màn hình có mốc mỗi 10 giây, góc phải ghi quãng đường còn lại tính bằng cm.
- Trúng dao: đậu bị cắt đúng theo mặt phẳng của lưỡi, giữ phần lớn hơn. Miếng rời trượt theo mặt cắt, rơi xuống thớt và nằm lại.
- Còn dưới 10%: thua, đậu thành canh miso. Tới nơi: đậu lao lên cụng trán đầu bếp.

| Pha | Giờ chơi | Đòn | Lúc trúng (giây) | Thời gian bay |
| --- | --- | --- | --- | --- |
| 1 | 0–10 | nhát đơn, nghiêng trái/phải | 2,8 · 4,2 · 5,6 · 7,0 · 8,4 · 9,8 | 1,22 |
| 2 | 10–20 | đơn, hai lần đôi, cuối pha chéo | 11,0 rồi mỗi 0,8 giây | 0,70 |
| 3 | 20–30 | chéo mỗi 0,7 giây, rồi ba tấm lưới | 21,83 … 26,0 · lưới 27,43 · 28,63 · 29,8 | 0,68 · lưới 1,08 |
| 4 | 30–40 | **chém tàng hình**, lưỡi đứng | 31,47 … 39,37 | 0,60, không vẽ đường bay |
| 5 | 40–50 | như pha 2 nhưng gần gấp đôi tốc độ | 40,7 … 49,95 | 0,50 |
| 6 | 50–60 | loạt vạch đỏ dồn dập, chém nát gian bếp | năm loạt, đòn kết 59,45 | 0,72 · đòn kết 0,95 |

Bảng đầy đủ nằm ở `SCORE` trong `src/attacks.ts`.

## 2. Khung hình và máy quay

Hệ toạ độ: `x` sang phải, `y` lên, `z` về phía người chơi. Mặt thớt là `y = 0`, mép thớt phía đầu bếp là `z = 0`. Gian bếp đứng yên, đậu và máy quay tiến về `z` nhỏ dần.

- Mặt trước của đậu: `z = 1,5 + quãng còn lại(cm) / 10` (từ 31,5 về 1,5).
- Máy quay cách mặt trước đậu 11,6; cao 4,2; chúi 5,46° suốt ván; góc nhìn dọc 35,9° (khung 2:1). Đo lại từ khoảng cách chân đậu đến mép thớt xa ở bốn khung hình, lệch tối đa 3 px. Khung hình gốc rộng 1134 px, ảnh so sánh chỉ giữ 1110 px. Bám theo đậu 22%, nhìn theo 40%.
- Màn hình chờ: `x = 1,17`, `y = 3,1`, cách đậu 10,5, chúi 2,4°.
- Đậu rộng 1,0 × cao 1,2 × sâu 0,85. Mặt trước cao khoảng 16% chiều cao khung.

## 3. Mặt bằng gian bếp (đo từ phối cảnh)

| Vật | Vị trí |
| --- | --- |
| Thớt | `x ±2`, `z 0…46`, mặt `y = 0`, dày 0,5, cạnh bo nhẹ |
| Mặt bàn hai bên | `x ±4,1`, mặt `y = −0,3`, `z 0…48`, màu kem, sáng rực ở `z < 16`, tối dần về phía người chơi |
| Sàn | `y = −10,5` |
| Kệ trái | mặt trước `x = −7,5`, sâu 2,8, `z −9…50`, cột mỗi 15,6 (−9 · 6,7 · 22,3 · 38) |
| Tủ lạnh inox phải | mặt `x = 6,2`, `z −9…9`, cao tới trần, hai cánh, khe ngang ở `y ≈ 2,1` |
| Kệ phải | mặt trước `x = 6,2`, `z 11…50`, cột mỗi 9,5 |
| Các tầng kệ | mặt trên `y ≈ 6,5 · 3,4 · 0,2 · −3,0 · −6,2` |
| Máy hút mùi | `x −7,5…6,2`, mép trước `z ≈ −7,5`, `y 7,6…8,5`, hai dải đèn ngay dưới |
| Tường sau | `z ≈ −12`, gạch đứng xanh rêu, thanh treo muôi chảo `y ≈ 5,7` |
| Bếp | `z −12…−7,5`, mặt `y ≈ 0,2`, lửa xanh, nồi inox `x −4,5`, nồi đồng `x 5` |
| Trần | `y ≈ 8,6`, đen; ống đèn dài `x 0`, `z 9…26`; ống tròn chạy dọc `x ≈ 3,5` |
| Đầu bếp | đứng ở `z ≈ −2,4`; đỉnh mũ `y ≈ 6,85`, cằm 4,75, vai 4,3, thắt lưng 1,2, vai rộng ±1,9 |

Đồ bày trên mặt bàn hai bên: chai nâu cao, lọ xanh, nồi đồng, chồng bát kem, thìa sứ trắng, ấm đen, cốc xanh. Chúng bị cắt thật khi lưỡi dao đi qua.

Ánh sáng: nền tối, đèn ấm từ trên, mặt bàn gần đầu bếp sáng rực, inox loá vệt dài, tường xanh rêu loang sáng, bụi bay. Bóng mềm, hạt phim nhẹ, tối góc, vầng sáng quanh đèn và lưỡi chém.

## 4. Lưỡi chém

- Mỗi nhát là một **lưỡi liềm bay** nằm gọn trong mặt phẳng chém (mặt phẳng chứa trục `z`), cong về phía người chơi, mép trước sáng trắng, thân xanh nhạt trong suốt. Nhìn gần thẳng cạnh nên lúc ở xa chỉ thấy một vạch trắng mảnh; khi mặt phẳng lệch xa máy quay thì thấy cả lưỡi liềm xanh lướt qua.
- Chạm đậu: một vạch trắng dày cháy sáng đúng một khung hình, rồi tắt trong khoảng 0,15 giây.
- Chân lưỡi cày một rãnh sáng ấm trên thớt, rồi nguội dần.
- Lưới: khối khung dây 4×4 ô phát sáng, rộng 1,7, cao 1,86, có chiều sâu, trượt trên thớt ở một bên.
- Pha 4: không thấy gì trong lúc bay. Báo hiệu là tư thế: đầu bếp nghiêng người đưa dao tới đúng chỗ sắp chém, nắm tay hạ xuống ngang thắt lưng đúng lúc ném (0,6 giây trước khi trúng), cùng lúc một vạch sáng đứng đúng chỗ sẽ chém từ mép thớt lên ngang vai, kèm vài tia lửa ở chân, tắt sau khoảng 0,15 giây. Cả vạch sáng lên lần nữa khi trúng.
- Pha 6: vạch **đỏ** hiện trước, trắng xoá khi trúng; nhiều vạch chồng nhau thành chữ V, chữ X, luôn có một khe.

## 5. Đầu bếp

Người đàn ông trưởng thành làm bếp kiểu Nhật: mũ trắng thấp có nẹp, áo trắng vạt chéo tay lỡ rộng, tạp dề xanh đen ngang hông, da ngăm, tóc ngắn, mày xếch, mắt hẹp ánh vàng. Mỗi tay một con dao yanagiba dài. Lúc nghỉ, dao chĩa lên và ra trước, nằm dọc phía trong cẳng tay.

- Chém đơn: nâng một tay ngang vai hoặc đầu, vẩy xuống vào trong, người xoay theo.
- Chéo: cả hai tay. Lưới: bắt chéo hai cẳng tay rồi bung ra, hai dao dựng đứng.
- Càng gần càng chồm tới. Pha 6: vệt quét đỏ mờ sau lưỡi dao.
- Hết giờ: dừng tay, dao hạ thấp; thấy đậu tới sát thì trợn mắt há miệng, hai dao dựng lên.

## 6. Cảnh kết

Giây tính từ lúc chạm đích. Thắng:

| Giây | Cảnh |
| --- | --- |
| 0,1–0,5 | đầu bếp trợn mắt, há miệng |
| 0,53 | cắt sang máy quay bên phải, nhìn ngang mặt, cách 11,5 |
| 0,55–1,15 | đậu xoay người bay lên, **góc đậu cụng trán** ở 1,15 |
| 1,15–1,23 | khựng hình, lệch màu đỏ xanh, rung |
| 1,25–1,75 | đầu ngửa ra sau, mảnh trắng bắn tung, đậu văng lên cao, trán nổi cục đỏ ba tầng bóng loáng |
| 1,75–2,2 | máy quay vòng về phía trước, thấp sát thớt: vị trí `(2,3 · 4,1 · 13,1)`, chúi 8,6°, quay trái 3,9° |
| 2,35 | đậu rơi đúng đỉnh mũ, đầu bếp lả đi, cằm ngang mép thớt |
| 3,1 | bảng kết quả tối trượt vào từ phải (19% bề ngang), số đếm nhanh lên trong 0,5 giây |

Thua: đậu vụn ra, đầu bếp hạ dao khoảng 1,2 giây, cắt sang cận cảnh **bát canh miso** ấm áp, rồi bảng kết quả ghi số cm đã đi.

## 7. Âm thanh

- Nền: tiếng ù trầm 60–150 Hz, hơi rung, lúc gần lúc xa.
- Vung dao: tiếng xoẹt ngắn 1–14 kHz đúng lúc lưỡi rời dao.
- Lưỡi đang bay: tiếng rít 2,5–14 kHz to dần đều từ gần như không nghe tới cực đại lúc trúng, rồi tắt phụt.
- Lúc trúng: tiếng chém sắc, sau đó 0,1 giây là một tiếng trầm.
- Pha 4: mọi tiếng nền lặng hẳn, chỉ còn tiếng dao.
- Cụng trán: tiếng "cốc" trầm 150–400 Hz, khựng, rồi rơi nhẹ trên mũ.

## 8. Chỗ bản dựng khác video có chủ ý

- **Tên và chữ:** giữ tên TOFU DASH, lời tiếng Việt và tiếng Anh tự viết. Không dùng chữ 斬撃豆腐 hay câu chữ của bản gốc.
- **Không có** bảng xếp hạng trên mạng, ô nhập tên, quảng cáo và nút đăng lên X. Thay bằng kỷ lục lưu trên máy, luyện tập từng phần và nút chia sẻ của hệ điều hành.
- **Vết sượt dưới 0,3%** tính là né được, vì mắt không thấy vết cắt.
- **Tiếp tục sau khi tạm dừng** có 0,9 giây để đưa tay về vị trí.
- Kệ bên phải ở `x = 6,2`. Trong video kệ này có vẻ xa hơn, khoảng 7–8,4. Dời kệ phải dựng lại phần cắt gian bếp.
