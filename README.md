# TOFU DASH – Cuộc đào tẩu của đậu phụ

Game phản xạ 3D một người chơi trong trình duyệt. Đậu tự chạy 300 m trong 60 giây. Người chơi né dao và cố giữ lại càng nhiều đậu càng tốt.

[**Chơi trên GitHub Pages**](https://truongvukt2000.github.io/chemdauhu/)

![Menu](docs/menu.png)

## Chạy trên máy

Đã kiểm tra với Node.js 24.24, npm 11 và trình duyệt có WebGL 2.

```sh
npm ci
npm run dev
```

Mở địa chỉ Vite in ra, mặc định là [localhost:5173](http://localhost:5173). Để thử từ điện thoại cùng mạng nội bộ, dùng `npm run dev -- --host` rồi mở địa chỉ Network. Để dựng bản phát hành, chạy

```sh
npm run build
npm run preview -- --host 127.0.0.1 --port 4173 --strictPort
```

Đưa **nội dung** thư mục `dist/` lên static hosting qua HTTP hoặc HTTPS. Các URL tài sản là đường dẫn tương đối, dùng được cả ở thư mục con. Không cần tài khoản, biến môi trường, CDN hay backend. Mở trực tiếp qua `file://` có thể khiến trình duyệt chặn ES module.

## GitHub Pages

Khi đẩy commit lên `main`, [workflow Pages](.github/workflows/pages.yml) cài dependencies theo lockfile, chạy unit test, build rồi xuất bản riêng `dist/`. Có thể chạy lại bằng **Actions → Deploy TOFU DASH to GitHub Pages → Run workflow**. Để kiểm tra bản đang chạy trên GitHub sau khi cài trình duyệt Playwright, dùng

```sh
GAME_URL=https://truongvukt2000.github.io/chemdauhu/ npm run smoke
```

## Cách chơi

- Chọn **Dễ** (28 đợt, cảnh báo dài hơn và ô xanh chỉ chỗ né) hoặc **Thường** (36 đợt). Nhấn **Bắt đầu**.
- Giữ **A/D** hoặc **←/→** để đi ngang. Trên điện thoại, vuốt ngang ở vùng chơi. Có thể kéo bằng chuột. Đậu đuổi theo vị trí đích của thao tác vuốt với cùng giới hạn tốc độ như bàn phím.
- Đường đỏ khóa vị trí lúc cảnh báo. Vạch sáng chạy dọc đường cắt. Đưa cả phần đậu còn lại ra khỏi đường đỏ trước khi dao chạm. Mỗi 10 giây chuyển pha qua cắt đơn, chéo, song đao, lưới, tăng tốc và màn cuối.
- Điểm bằng phần trăm diện tích còn lại. Dưới 10% là thua, đúng 10% vẫn sống. Chuỗi tính theo số đợt liên tiếp né trọn vẹn và được báo riêng. Chỉ khi về đích mới ghi kỷ lục, riêng cho từng độ khó.
- Nhấn **P**, **Esc** hoặc nút tạm dừng. Khi tab bị ẩn, game tự dừng và chờ bạn tiếp tục. Trong Cài đặt có tiếng Việt / English, âm lượng, tắt âm và giảm chớp/rung. Tùy chọn và kỷ lục lưu ở `localStorage` với khóa `tofu-dash:v1`. Khi trình duyệt chặn bộ nhớ, game vẫn chơi được trong phiên hiện tại.

### Tái hiện một ván

Seed 32 bit xuất hiện khi tạm dừng và ở màn kết quả. Nút mũi tên vòng bên phải nút Chơi lại dùng lại seed. Nút Chơi lại chính lấy seed mới, trừ khi URL đã ghim một seed như [ván 8172](http://localhost:5173/?seed=8172). Cùng seed và độ khó tạo cùng lịch, hướng và độ lệch đòn. Vì đầu bếp nhắm vào hình dạng và vị trí thực tại thời điểm cảnh báo, để tái hiện chính xác cần cùng thao tác theo tick.

## Kiểm thử

```sh
npm test
npx playwright install chromium webkit
npm run e2e
npm run live
```

Hai lệnh Playwright trên tự khởi động Vite ở cổng 5186, chạy lần lượt. Để thử **bản build** trên Chromium và WebKit, bật preview ở cổng 4173 như trên, rồi chạy `npm run smoke` trong terminal khác. Ảnh của smoke test lưu tại `screenshots/`. Ảnh theo pha của `npm run e2e` lưu ở `test-results/` và có thể bị xóa khi chạy Playwright lần sau.

| Phạm vi | Đã kiểm tra |
| --- | --- |
| Hình học | Cắt 50% rồi 25%, cắt chéo qua góc, tịnh tiến XY, sượt và cắt ngoài, đòn trùng, bảo toàn diện tích, cạnh kín, pháp tuyến hướng ra, ngưỡng đúng 10%. |
| Lịch và tốc độ | 250 seed × 41 vị trí × 2 mức cho toàn bộ đợt, chừa 250 ms cho khung chậm và 250 ms phản ứng. Thêm 1.000 seed sử dụng đa giác đã cắt. Ván né trọn ở bước khung 1/60, 1/10 và 1/4 giây. |
| Chromium | Desktop 1280 × 800 và mobile giả lập 390 × 844. Menu, hướng dẫn, cài đặt, phím, sự kiện chạm, giữ trang đứng yên, pause/resume, mô phỏng sự kiện ẩn tab, thua, thắng sau khi bị cắt, restart, kỷ lục sau reload và lỗi console. So sánh các đỉnh mesh kết quả với đa giác thật. Kiểm tra số geometry qua 8 lần chơi lại. |
| Thời gian thực | Playwright điều khiển con trỏ theo đường né đã tính, không tua đồng hồ. Cả hai viewport hoàn thành 7.200 tick, 36/36 đợt, 100% với seed 137531. Chromium trên Apple M4 dùng ANGLE Metal đạt khoảng 60 FPS, p95 khoảng 17,6 ms/khung ở cả hai lượt. |
| Bản phát hành | Chromium và Playwright WebKit trên macOS ở 1440 × 900 và 390 × 844. Kiểm tra tải tài sản, vào ván, pause, đổi ngôn ngữ, tiếp tục, mất diện tích và quay về menu. |

**Giới hạn.** Chưa thử Safari trực tiếp, iPhone hoặc Android vật lý, Firefox, các GPU yếu và phiên chơi kéo dài nhiều giờ. WebKit trên Mac và viewport giả lập không đại diện cho phần cứng điện thoại. Số FPS là phép đo cục bộ, tốc độ tùy GPU và trình duyệt. Các bài né tự động kiểm tra tính khả thi về tốc độ, chưa đo mức khó với người chơi thật. SFX tổng hợp bằng Web Audio sau thao tác người dùng, chưa thử loa hoặc chế độ im lặng của iPhone.

## Mã nguồn

- [cut.ts](src/cut.ts) và [mesh.ts](src/mesh.ts) lưu đa giác lồi XY ngược chiều kim đồng hồ, dày 1,45 theo Z. Với đường thế giới `x − m·y = b`, hằng số local là `b − ox + m·oy`. Cắt theo dấu ở từng đỉnh, chia sẻ giao điểm, bỏ qua phần diện tích rất nhỏ trong sai số 1e−9. Giữ nửa lớn hơn, hòa thì giữ phía âm. Hai nắp được chia tam giác hình quạt, các cạnh được nối bằng cặp tam giác.
- [attacks.ts](src/attacks.ts) chiếu đa giác hiện tại lên pháp tuyến từng đường để chọn chỗ né với biên 0,32–0,40 theo X. Với độ dốc tối đa 0,78, nửa độ rộng chiếu tối đa là 1,524. Độ dịch cần thiết tối đa 1,524 + 0,47 + 0,40 = 2,394. Đi với tốc độ 8 đơn vị/giây mất dưới 0,30 giây. Cảnh báo ngắn nhất kéo dài 109/120 giây. Khi ở ngoài vùng giữa ±0,45, hướng né ưu tiên quay vào tâm.
- [game.ts](src/game.ts), [input.ts](src/input.ts) và [main.ts](src/main.ts) chạy mô phỏng 120 Hz, chặn delta quá 250 ms, xử lý một lần theo thứ tự mảng khi nhiều đường chạm cùng tick. Ở tốc độ dưới 4 FPS, thời gian mô phỏng có thể chậm hơn đồng hồ thực.
- [scene.ts](src/scene.ts), [tofu.ts](src/tofu.ts), [chef.ts](src/chef.ts), [track.ts](src/track.ts) và [telegraph.ts](src/telegraph.ts) dựng cảnh WebGL, chuyển động tương đối của thớt và đường cắt. DPR giới hạn 1,5 hoặc 1,75 theo tỉ lệ màn hình. Mesh đậu được dựng lại khi đa giác đổi, giải phóng geometry cũ. Tối đa 12 mảnh rơi, tồn tại 0,94 giây. Màn kết quả dùng lại mesh của ván.
- [ui.ts](src/ui.ts), [audio.ts](src/audio.ts) và [storage.ts](src/storage.ts) tách giao diện, SFX và lưu cục bộ. Các hàm thăm dò Playwright chỉ có trong mode e2e.

## Tài sản

Phông bếp riêng được tạo bằng ImageGen tích hợp, xem [prompt và đường dẫn](ART.md). Nhân vật, dao, đồ gốm, thớt, vật trang trí, biểu tượng và logo được dựng bằng Three.js, Canvas, CSS và SVG. SFX tự tổng hợp, không có nhạc nền. Font Lilita One, Baloo 2, Be Vietnam Pro được đóng gói cục bộ. Giấy phép font và Three.js nằm trong [public/licenses](public/licenses/).
