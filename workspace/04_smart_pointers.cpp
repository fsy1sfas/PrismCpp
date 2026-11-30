// ============================================================
// 04. 现代 C++ 第一课：智能指针（告别手写 new / delete）
// ============================================================

#include <iostream>
#include <memory>
#include <string>
#include <vector>

struct Tower {
    std::string name;
    int dps;

    Tower(std::string n, int d) : name(std::move(n)), dps(d) {
        std::cout << "[建造炮塔] " << name << " (DPS=" << dps << ")\n";
    }
    ~Tower() {
        std::cout << "[自动拆除] " << name << " 内存已释放\n";
    }
};

int main() {
    // 1. unique_ptr：独占所有权，零额外性能开销，95% 场景首选
    std::vector<std::unique_ptr<Tower>> defenseLine;
    defenseLine.push_back(std::make_unique<Tower>("霜雷超导塔", 240));
    defenseLine.push_back(std::make_unique<Tower>("炎樱灼瓣塔", 310));

    // 所有权转移必须显式 std::move
    auto movedTower = std::move(defenseLine[0]);
    std::cout << "已转移所有权到 movedTower: " << movedTower->name << '\n';

    // 2. shared_ptr：多人共享同一份资源（引用计数归零时自动释放）
    auto bossAura = std::make_shared<Tower>("星核灯塔", 500);
    {
        auto refCopy = bossAura;
        std::cout << "星核灯塔当前引用计数 = " << bossAura.use_count() << '\n';
    }
    std::cout << "离开内层作用域后引用计数 = " << bossAura.use_count() << '\n';

    return 0;
}
