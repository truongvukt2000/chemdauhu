# Tài sản hình ảnh

Mọi mô hình và ảnh trong game được tạo bằng mã, không dùng model, texture hay ảnh tải về. Cần Blender 5.3 trong `PATH`.

| Kết quả | Nguồn | Lệnh tạo lại |
| --- | --- | --- |
| `public/kitchen/` | [tools/kitchen.py](tools/kitchen.py) | `blender -b -P tools/kitchen.py` |
| `public/chef.glb` | [tools/chef.py](tools/chef.py) | `blender -b -P tools/chef.py -- --work THU_MUC_TAM --out public/chef.glb --blend art/Chef.blend` |
| `public/soup.webp`, `public/soup-tall.webp` | [tools/soup.py](tools/soup.py) | xem phần đầu của tệp |

Mã là bản gốc. Các lệnh trên cũng ghi cảnh Blender vào `art/*.blend` để xem và chỉnh thử. Những tệp này không nằm trong git.

- **Gian bếp:** ánh sáng nướng sẵn bằng Cycles vào lightmap và màu đỉnh, phản chiếu tính lúc chạy từ hai ảnh toàn cảnh cũng nướng sẵn. Đồ trên bàn là các mesh `Prop_*` riêng vì bị cắt đôi trong lúc chơi.
- **Đầu bếp:** đầu, tay và mũ tạc bằng trường khoảng cách, áo mô phỏng vải, da và vải có ảnh màu, pháp tuyến, độ nhám riêng. Nhân vật là thiết kế riêng của dự án.
- **Chữ số và tên game:** đường SVG trong [src/glyphs.ts](src/glyphs.ts).

Xem nhanh một thời điểm bất kỳ trong ván, với server `npx vite --mode e2e --host 127.0.0.1 --port 5190 --strictPort` đang chạy:

```sh
node tools/shot.mjs /tmp/a.jpg 40.8
```

## Bản cũ

Bản 1.0.0 với phông nền ImageGen nằm ở commit `75a2d1f`. Game hiện tại không dùng các tệp đó.
