# TOFU DASH – Ba mét tới đầu bếp

Game phản xạ 3D một người chơi, chạy trong trình duyệt. Bạn là một miếng đậu phụ. Đầu bếp đứng cách ba mét và ném lưỡi chém về phía bạn. Né trong 60 giây, giữ lại càng nhiều càng tốt, rồi húc góc đậu vào trán ông ta.

[**Chơi trên GitHub Pages**](https://truongvukt2000.github.io/chemdauhu/)

![Màn hình chờ](docs/menu.png)

## Chạy trên máy

Cần Node.js 24 và trình duyệt có WebGL 2.

```sh
npm ci
npm run dev
```

Mở địa chỉ Vite in ra, mặc định là [localhost:5173](http://localhost:5173). Để thử từ điện thoại cùng mạng nội bộ, dùng `npm run dev -- --host` rồi mở địa chỉ Network. Dựng bản phát hành:

```sh
npm run build
npm run preview -- --host 127.0.0.1 --port 4173 --strictPort
```

Đưa nội dung thư mục `dist/` lên static hosting. Đường dẫn tài sản là tương đối nên chạy được trong thư mục con. Không cần tài khoản, biến môi trường, CDN hay backend.

Khi đẩy commit lên `main`, [workflow Pages](.github/workflows/pages.yml) chạy unit test, build rồi xuất bản `dist/`.

## Cách chơi

- **Chuột:** đậu đi theo con trỏ. **Cảm ứng:** đặt ngón tay ở đâu cũng được rồi kéo ngang. **Phím:** A/D hoặc ←/→.
- Lưỡi chém cắt đúng theo mặt phẳng của nó. Bạn giữ phần lớn hơn, phần rời nằm lại trên thớt. Còn dưới 10% là thua.
- **P** hoặc **Esc** để tạm dừng. Game tự dừng khi bạn chuyển sang cửa sổ khác. Khi tiếp tục, game chờ 0,9 giây để bạn đưa tay về vị trí.

| Phần | Còn lại | Đòn |
| --- | --- | --- |
| 1 | 300–250 cm | Nhát đơn |
| 2 | 250–200 cm | Nhanh hơn, có nhát đôi |
| 3 | 200–150 cm | Nhát chéo hình chữ X, ba tấm lưới |
| 4 | 150–100 cm | Lưỡi chém tàng hình, phải đọc con dao trên tay đầu bếp |
| 5 | 100–50 cm | Nhanh gần gấp đôi |
| 6 | 50–0 cm | Loạt vạch đỏ, gian bếp vỡ vụn, rồi đòn cuối |

Mục **Kỷ lục & luyện tập** cho bắt đầu từ bất kỳ phần nào. Ván luyện tập không tính kỷ lục. Cài đặt có tiếng Việt / English, âm lượng, giảm chớp và rung, đồ họa Tự động / Thấp / Vừa / Cao. Tùy chọn và kỷ lục lưu trong `localStorage`, khóa `tofu-dash:v2`.

Thêm `?seed=5` vào địa chỉ để cố định lưỡi chém của ván đầu. Nút chơi lại cùng lưỡi chém ở màn kết quả lặp lại đúng ván vừa xong.

## Kiểm thử

```sh
npm test
npx playwright install chromium webkit
npm run e2e
npm run live
npm run smoke
```

- `npm test`: luật, hình học, lịch đòn, động tác đầu bếp, cắt đồ vật, âm thanh, điều khiển và lưu trữ. Có người chơi giả lập dùng bàn phím với độ trễ 0,16 giây, chạy 300 ván.
- `npm run e2e`: Chromium ở cỡ máy tính và điện thoại. Cảnh kết, hình vẽ khớp với luật cắt, rò rỉ bộ nhớ, ngân sách đồ họa, mọi màn hình, lỗi tải, mất WebGL.
- `npm run live`: một ván thật dài 60 giây, không tua đồng hồ, đo tốc độ khung hình.
- `npm run smoke`: kiểm tra bản build trên Chromium và WebKit. Cần preview đang chạy ở cổng 4173, hoặc đặt `GAME_URL` để thử bản đã phát hành.

Kết quả lần chạy gần nhất và những gì chưa thử nằm trong [docs/HANDOFF.md](docs/HANDOFF.md).

## Mã nguồn

Luật chơi không biết gì về hình ảnh. Hình ảnh chỉ đọc trạng thái ván, không đổi kết quả.

| Tệp | Việc |
| --- | --- |
| [attacks.ts](src/attacks.ts) | Bảng nhịp `SCORE`, chọn chỗ chém theo vị trí người chơi, luôn chừa một lối tới kịp |
| [cut.ts](src/cut.ts), [game.ts](src/game.ts) | Cắt đa giác, ván chơi 120 bước mỗi giây |
| [input.ts](src/input.ts), [main.ts](src/main.ts) | Chuột, cảm ứng, phím, vòng lặp, khôi phục khi lỗi |
| [layout.ts](src/layout.ts), [frame.ts](src/frame.ts) | Kích thước chung của cảnh, giao kèo giữa các phần hình ảnh |
| [scene.ts](src/scene.ts), [director.ts](src/director.ts) | Ghép cảnh, máy quay và lịch cảnh kết |
| [light.ts](src/light.ts), [post.ts](src/post.ts), [quality.ts](src/quality.ts) | Ánh sáng, vầng sáng và chất phim, ba mức đồ họa |
| [kitchen.ts](src/kitchen.ts), [slicing.ts](src/slicing.ts), [shatter.ts](src/shatter.ts) | Gian bếp, đồ vật bị chém đôi, gian bếp vỡ thành mảng |
| [chef.ts](src/chef.ts), [moves.ts](src/moves.ts) | Đầu bếp, động tác và biểu cảm |
| [blades.ts](src/blades.ts), [tofu.ts](src/tofu.ts), [particles.ts](src/particles.ts) | Lưỡi chém, miếng đậu, hạt và giọt |
| [ui.ts](src/ui.ts), [glyphs.ts](src/glyphs.ts) | Giao diện, chữ số và tên game vẽ bằng SVG |
| [audio.ts](src/audio.ts) | Âm thanh tổng hợp |

## Tài sản

Mô hình, ảnh, chữ và âm thanh đều tự dựng bằng mã trong kho này. Cách tạo lại nằm trong [ART.md](ART.md). Luật, nhịp và bố cục đo từ video tham khảo, ghi trong [docs/REFERENCE.md](docs/REFERENCE.md). Font Be Vietnam Pro và Three.js có giấy phép trong [public/licenses](public/licenses/).
