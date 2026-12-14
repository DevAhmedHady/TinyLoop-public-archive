using App;
using Xunit;

public class OrderServiceTests
{
    [Fact]
    public void TotalAppliesDiscountOverThreshold()
    {
        var s = new OrderService();
        var lines = new[] { new OrderLine("A", 2, 300m), new OrderLine("B", 1, 500m) };
        Assert.Equal(990m, s.Total(lines));
    }

    [Fact]
    public void TotalWithoutDiscount() => Assert.Equal(30m, new OrderService().Total(new[] { new OrderLine("A", 3, 10m) }));

    [Fact]
    public void EmptyIsZero() => Assert.Equal(0m, new OrderService().Total(Array.Empty<OrderLine>()));
}
