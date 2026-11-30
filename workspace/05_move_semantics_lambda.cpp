// ============================================================
// 05. 现代 C++ 精华：Lambda 表达式 + STL 算法流水线
// ============================================================

#include <algorithm>
#include <iostream>
#include <string>
#include <vector>

struct Monster {
    std::string name;
    int hp;
    bool isBoss;
};

int main() {
    std::vector<Monster> wave = {
        {"史莱姆", 60, false},
        {"碎岩守门人", 3200, true},
        {"暗影狼", 140, false},
        {"蒸汽魔龙", 4800, true},
        {"盾兵", 260, false},
    };

    // 使用 Lambda 按血量从高到低排序
    std::sort(wave.begin(), wave.end(), [](const Monster& a, const Monster& b) {
        return a.hp > b.hp;
    });

    int bonusDamage = 50;
    // 捕获外部变量 bonusDamage 的 Lambda
    auto calcHitsNeeded = [bonusDamage](const Monster& m) {
        int hit = 100 + bonusDamage;
        return (m.hp + hit - 1) / hit;
    };

    std::cout << "=== 血月魔潮威胁排行 ===\n";
    for (const auto& m : wave) {
        std::cout << (m.isBoss ? "[BOSS] " : "[小怪] ")
                  << m.name << " | HP=" << m.hp
                  << " | 预计需挥砍 " << calcHitsNeeded(m) << " 刀\n";
    }

    return 0;
}
