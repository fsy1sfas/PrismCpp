// ============================================================
// 02. 重温 OOP + RAII 生命周期追踪器
// 直观看到 C++ 对象的构造、拷贝、移动、析构到底在什么时候发生！
// ============================================================

#include <iostream>
#include <string>
#include <utility>

class GuardedResource {
public:
    explicit GuardedResource(std::string name) : name_(std::move(name)) {
        std::cout << "[+ 构造] " << name_ << '\n';
    }

    GuardedResource(const GuardedResource& other) : name_(other.name_ + "_copy") {
        std::cout << "[C 拷贝] " << name_ << '\n';
    }

    GuardedResource(GuardedResource&& other) noexcept : name_(std::move(other.name_)) {
        other.name_ = "(已被掏空)";
        std::cout << "[M 移动] " << name_ << '\n';
    }

    ~GuardedResource() {
        std::cout << "[- 析构] " << name_ << '\n';
    }

    void ping() const {
        std::cout << "  -> 正在使用资源: " << name_ << '\n';
    }

private:
    std::string name_;
};

int main() {
    std::cout << "进入作用域...\n";
    {
        GuardedResource a("Texture_Skyhaven");
        GuardedResource b = a;              // 触发拷贝构造
        GuardedResource c = std::move(a);   // 触发移动构造（零拷贝转移所有权）
        b.ping();
        c.ping();
    } // 离开花括号自动按逆序析构，绝不泄漏！
    std::cout << "已安全离开作用域。\n";
    return 0;
}
