# ============================================================
# 07. Python 3.12 快速体验（按 F5 直接运行，报错同样弹水晶诊断！）
# ============================================================

def analyze_playlist(songs):
    print("=== Prism Studio · Python 3.12 运行成功 ===")
    for idx, (title, artist, year) in enumerate(songs, 1):
        print(f"  {idx}. [{year}] {artist} - 《{title}》")

    # 提示：把下一行注释去掉再按 F5，体验 Python 报错行红光 + 水晶玻璃 AI 诊断！
    # avg_year = sum(s[2] for s in songs) / 0
    avg_year = sum(s[2] for s in songs) / len(songs)
    print(f"\n平均发行年份：{avg_year:.1f}")


if __name__ == "__main__":
    playlist = [
        ("陀飞轮", "陈奕迅", 2010),
        ("葡萄成熟时", "陈奕迅", 2005),
        ("交换余生", "林俊杰", 2020),
        ("回到过去", "周杰伦", 2002),
    ]
    analyze_playlist(playlist)
