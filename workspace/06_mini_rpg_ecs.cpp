// ============================================================
// 06. 实战小游乐场：交互式迷你战斗（支持下方终端标准输入 stdin！）
// ============================================================

#include <iostream>
#include <memory>
#include <string>

struct Hero {
    std::string name;
    int hp = 120;
    int atk = 32;
};

int main() {
    Hero hero{"浮空岛主"};
    int bossHp = 110;

    std::cout << "=== 迷你东桥遭遇战 ===\n";
    std::cout << "碎岩守门人出现！Boss HP = " << bossHp << "\n";
    std::cout << "在下方控制台输入指令 (1=轻斩, 2=蓄力重劈, q=撤退) 并回车：\n" << std::flush;

    std::string cmd;
    while (bossHp > 0 && hero.hp > 0 && (std::cin >> cmd)) {
        if (cmd == "q") {
            std::cout << "已安全撤退回樱花岛。\n";
            break;
        }
        int dmg = (cmd == "2") ? hero.atk * 2 : hero.atk;
        bossHp = std::max(0, bossHp - dmg);
        std::cout << ">> " << hero.name << " 造成 " << dmg << " 点伤害！Boss 剩余 HP: " << bossHp << "\n";

        if (bossHp == 0) {
            std::cout << "\n★ 胜利！星灯赐福已解锁！\n";
            break;
        }
        hero.hp = std::max(0, hero.hp - 18);
        std::cout << "<< Boss 反击！英雄剩余 HP: " << hero.hp << "\n" << std::flush;
    }

    return 0;
}
