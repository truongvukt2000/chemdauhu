# Bàn giao TOFU DASH

Cập nhật: 2027-01-02, sau milestone **Dựng lại theo video tham khảo**.

## Trạng thái ngắn gọn

- Bản dựng lại theo video `HClhoylGfFg` đã được tạm chấp nhận ngày 2027-01-02, commit lên `main` và phát hành qua GitHub Pages.
- Bản trước đó (1.0.0) là commit `75a2d1f`. Muốn quay về: `git revert` commit dựng lại rồi push.
- Chưa bắt đầu V2 (nhiều đầu bếp, chế độ chơi) và V3 (online). Không làm backend trước khi đồ họa và V2 được nghiệm thu.

## Đã làm

| Phần | Nội dung |
| --- | --- |
| Luật và nhịp | 60 giây, 300 cm, sáu phần theo đúng mốc giờ trong video, bảng `SCORE` trong `src/attacks.ts`. Luôn chừa một lối tới kịp |
| Hình ảnh | Gian bếp dựng bằng Blender với ánh sáng nướng sẵn, đầu bếp mới, lưỡi chém bay, lưới, chém tàng hình, vạch đỏ |
| Phá hủy | Đồ trên bàn bị chém đôi đúng đường dao. Từ giây 50 gian bếp vỡ thành mảng theo từng đòn |
| Cảnh kết | Thắng: đậu cụng trán, nổi cục u ba tầng, rơi xuống đỉnh mũ. Thua: đậu vụn ra rồi thành bát canh miso |
| Giao diện | Tiếng Việt và tiếng Anh, kỷ lục, luyện tập từng phần, cài đặt, giảm chớp và rung |
| Âm thanh | Tổng hợp bằng mã theo đường bao âm thanh đo từ video |

Số đo và những chỗ cố ý làm khác: [REFERENCE.md](REFERENCE.md). Cách tạo lại tài sản: [../ART.md](../ART.md).

## Kiểm thử lần cuối (2027-01-02, Apple M4)

| Lệnh | Kết quả |
| --- | --- |
| `npm test` | 110/110 đạt |
| `npm run e2e` | 20/20 đạt, Chromium cỡ máy tính và điện thoại |
| `npm run live` | 2/2 đạt. Ván thật 60 giây, 60 FPS, khung chậm nhất 16,8 ms, về đích 100% ở cả hai cỡ màn hình |
| `npm run smoke` | Chromium và WebKit, cỡ máy tính và điện thoại, đều đạt |
| `npm run build` | Đạt, `dist/` khoảng 12 MB |

Đỉnh lượt vẽ và tam giác mỗi khung, đủ mọi lượt: Thấp 89 và 216 nghìn, Vừa 130 và 376 nghìn, Cao 136 và 378 nghìn. Số của mức Vừa và Cao lấy từ ván thật, mức Thấp lấy tại năm thời điểm nặng nhất.

Hai lỗi trong chính bài kiểm thử đã sửa ở vòng cuối, không bỏ điều kiện nào:

- Bài ngân sách đồ họa trước đây luôn đạt vì chỉ đếm lượt hậu kỳ cuối. Nay đếm cả khung hình và ngân sách siết lại.
- Ngón tay giả trong `live.spec.ts` cộng dồn sai số nên tự trôi vào dao. Nay đặt thẳng tới chỗ cần né.

## Chưa kiểm tra

- iPhone hoặc điện thoại Android thật. Mọi kết quả điện thoại là giả lập.
- Safari và Firefox trên máy thật. WebKit của Playwright đạt, nhưng không thay được Safari.
- Chưa có người nghe âm thanh. Chỉ đo mức và phổ.
- Máy yếu. Số đo chỉ từ Apple M4. Mức Tự động hạ cấp mới chỉ thử bằng số liệu giả.

## Còn khác video

- Tường men bên trái phía sau kệ còn sáng hơn và nhiều vệt hơn một chút.
- Kệ bên phải gần hơn trong video.
- Giọt bắn ở cảnh cụng trán ít hơn trước ngực đầu bếp, và ở màn hình mật độ 1 các giọt nhỏ nhất hơi nhọn.
- Cảnh nhìn ngang: hai tấm kệ nghiêng khoảng 5°, trong video 6–7°.
- Mũ và đầu của đầu bếp hơi to hơn. Hốc mắt tối hơn một chút.

## Nguồn gốc

Mã, mô hình, ảnh, chữ và âm thanh đều tự dựng, không lấy tệp nào từ trò chơi trong video tham khảo. Bố cục, nhịp và hình ảnh bám sát trò chơi đó. Màn kết quả trong video ghi người làm là "くまお（X）".

## Tệp chỉ có trên máy tác giả

- `art/*.blend`: cảnh Blender, tạo lại được bằng lệnh trong [../ART.md](../ART.md).
- `docs/handover/` và `art/soma/`: mã nguồn, mô hình, công cụ và ảnh của bản đầu bếp Sōma chưa từng phát hành. Nên sao lưu riêng nếu muốn giữ.
- `public/licenses/baloo-2.txt` và `lilita-one.txt` còn trong git nhưng không cần nữa vì hai font đã bỏ.

## Việc tiếp theo

1. Thử trên iPhone thật.
2. Sửa theo góp ý sau khi chơi bản công khai.
3. Sau đó mới tới V2.
