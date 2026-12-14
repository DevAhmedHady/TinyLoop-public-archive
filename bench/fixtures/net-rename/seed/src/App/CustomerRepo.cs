namespace App;

public interface ICustomerStore
{
    string? Find(int id);
}

public class CustomerRepo : ICustomerStore
{
    private readonly Dictionary<int, string> _data = new() { [1] = "Nour" };
    public string? Find(int id) => _data.TryGetValue(id, out var n) ? n : null;
}
