// ============================================================
// 01. 欢迎来到 Prism C++ Studio（液态玻璃 AI C++ 工作台）
// ============================================================
// 快捷体验：
// 1. 按 F5（或点顶部「编译运行」）立刻用本机 VS2022 MSVC 编译运行
// 2. 把下面第 23 行注释去掉制造一个报错，按 F5 后点报错行旁的「✦ AI 诊断」
//    体验从报错行直接渐变绽放的【液态水晶玻璃诊断卡】！
// 3. 选中任意代码按 Ctrl+K，直接行内召唤 AI 改写 + 红绿 Diff 对比
// 4. 写代码时试试按 Tab 接受幽灵自动补全（或按 Alt+\ 触发 AI 续写）
// ============================================================

#include <iostream>
#include <string>
#include <vector>

struct Song {
    std::string title;
    std::string artist;
    int year;
};

int main() {
    // 提示：把下一行注释去掉再按 F5，就能立刻体验「报错行高亮 + 水晶玻璃 AI 诊断」！
    // std::vector<int> broken = "hello_cpp_error";

    std::vector<Song> playlist = {
        {"陀飞轮", "陈奕迅", 2010},
        {"葡萄成熟时", "陈奕迅", 2005},
        {"交换余生", "林俊杰", 2020},
        {"回到过去", "周杰伦", 2002},
    };

    std::cout << "=== Prism C++20 运行成功 ===\n";
    for (const auto& [title, artist, year] : playlist) {
        std::cout << "  [" << year << "] " << artist << " - 《" << title << "》\n";
    }

    return 0;
}
